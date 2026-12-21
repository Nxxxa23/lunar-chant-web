package app.lunarchant.server.account;

import static app.lunarchant.server.account.AccountSessionGuard.decimal;
import static app.lunarchant.server.account.AccountSessionGuard.now;
import static app.lunarchant.server.account.AccountSessionGuard.tokenHash;

import app.lunarchant.server.ServiceProperties;
import app.lunarchant.server.account.AccountSessionGuard.ActiveAccount;
import app.lunarchant.server.account.SessionRepository.Confirmation;
import app.lunarchant.server.account.SessionRepository.SessionRow;
import app.lunarchant.server.account.SessionRepository.StoredCredential;
import app.lunarchant.server.internal.ApiFailure;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@Service
class AccountSessionService {

  private static final int SAVED_ACCOUNT_LIMIT = 8;
  private static final int MAX_ATTEMPTS = 3;
  private final SessionRepository repository;
  private final AccountSessionGuard guard;
  private final CredentialCipher cipher;
  private final Duration sessionTtl;
  private final TransactionTemplate transactions;
  private final JsonMapper json;

  AccountSessionService(
      SessionRepository repository,
      AccountSessionGuard guard,
      CredentialCipher cipher,
      ServiceProperties properties,
      PlatformTransactionManager transactionManager,
      JsonMapper json) {
    this.repository = repository;
    this.guard = guard;
    this.cipher = cipher;
    this.sessionTtl = properties.sessionTtl();
    this.transactions = new TransactionTemplate(transactionManager);
    this.json = json;
  }

  SessionView confirm(SessionHeaders headers, ConfirmSession input) {
    if (!input.providerUserId().equals(input.providerUserId().strip())
        || (input.provider().equals("kugou") && input.providerUserId().equals("legacy-kugou"))) {
      throw ApiFailure.invalidRequest();
    }
    byte[] hash = tokenHash(headers.token());
    for (int attempt = 1; ; attempt++) {
      try {
        return Objects.requireNonNull(
            transactions.execute(status -> confirmOnce(hash, headers, input)));
      } catch (ConcurrencyFailureException | DuplicateKeyException failure) {
        // The losing transaction may have raced the first insert of an account, session or attempt.
        if (attempt == MAX_ATTEMPTS) {
          throw failure;
        }
      }
    }
  }

  SessionView session(String token) {
    Optional<SessionRow> current = guard.findSession(token);
    for (int attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (current.isEmpty()) {
        return SessionView.VISITOR;
      }
      SessionRow session = current.get();
      List<AccountSummary> accounts = repository.accounts(session.id());
      // The second read prevents mixing account lists and revisions across a concurrent change.
      current = guard.findSession(token);
      if (current.filter(session::equals).isPresent()) {
        return view(session, accounts);
      }
    }
    throw ApiFailure.accountChanged();
  }

  @Transactional
  public SessionView switchAccount(SessionHeaders headers, String targetId) {
    SessionRow session = guard.lockSessionForManagement(headers);
    long accountId = accountId(targetId);
    if (!repository.useAssociation(session.id(), accountId, session.revision() + 1)) {
      throw ApiFailure.accessDenied();
    }
    SessionRow next = repository.changeSession(session, accountId, null);
    return view(next, repository.accounts(next.id()));
  }

  @Transactional
  public SessionView removeAccount(SessionHeaders headers, String targetId) {
    SessionRow session = guard.lockSessionForManagement(headers);
    long accountId = accountId(targetId);
    Long active =
        Objects.equals(session.activeAccountId(), accountId) ? null : session.activeAccountId();
    SessionRow next = repository.changeSession(session, active, null);
    if (!repository.removeAssociation(next.id(), accountId)) {
      throw ApiFailure.accessDenied();
    }
    return view(next, repository.accounts(next.id()));
  }

  @Transactional
  public void logout(SessionHeaders headers) {
    SessionRow session = guard.lockSessionForManagement(headers);
    repository.changeSession(session, null, now());
    repository.removeAssociations(session.id());
  }

  ActiveCredential activeCredential(SessionHeaders headers) {
    ActiveAccount active = guard.requireActiveAccount(headers);
    Optional<StoredCredential> credential =
        repository.credential(active.sessionId(), active.accountId());
    guard.requireActiveAccount(headers);
    StoredCredential stored = credential.orElseThrow(ApiFailure::accessDenied);
    return new ActiveCredential(
        Long.toString(active.accountId()),
        stored.provider(),
        cipher.decrypt(
            stored.ciphertext(), stored.keyVersion(), active.sessionId(), active.accountId()));
  }

  private SessionView confirmOnce(byte[] hash, SessionHeaders headers, ConfirmSession input) {
    Optional<Confirmation> prior = repository.lockConfirmation(input.attemptId());
    Optional<SessionRow> existing = repository.findSession(hash, true);
    LocalDateTime now = now();
    if (prior.isPresent()) {
      Confirmation receipt = prior.get();
      SessionRow session =
          existing
              .filter(row -> row.id() == receipt.sessionId())
              .orElseThrow(ApiFailure::accessDenied);
      if (!session.validAt(now) || !receipt.expiresAt().isAfter(now)) {
        throw ApiFailure.sessionExpired();
      }
      return receipt.sessionViewJson() == null
          ? view(session, repository.accounts(session.id()))
          : json.readValue(receipt.sessionViewJson(), SessionView.class);
    }
    SessionRow session =
        existing.orElseGet(() -> repository.createSession(hash, now.plus(sessionTtl)));
    if (!session.validAt(now)) {
      throw ApiFailure.sessionExpired();
    }
    if (headers.revision() != null) {
      AccountSessionGuard.matchRevisionAndAccount(session, headers);
    }
    long accountId = repository.upsertAccount(input, now);
    SessionRow next = repository.changeSession(session, accountId, null);
    byte[] encrypted = cipher.encrypt(input.credential(), next.id(), accountId);
    repository.saveAssociation(
        next.id(), accountId, encrypted, cipher.keyVersion(), next.revision(), now);

    List<AccountSummary> accounts = repository.accounts(next.id());
    if (accounts.size() > SAVED_ACCOUNT_LIMIT) {
      for (AccountSummary oldest : accounts.subList(SAVED_ACCOUNT_LIMIT, accounts.size())) {
        repository.removeAssociation(next.id(), Long.parseLong(oldest.id()));
      }
      accounts = accounts.subList(0, SAVED_ACCOUNT_LIMIT);
    }
    SessionView result = view(next, accounts);
    repository.saveConfirmation(
        input.attemptId(), next, accountId, json.writeValueAsString(result));
    return result;
  }

  private static long accountId(String value) {
    long parsed = decimal(value);
    if (parsed == 0) {
      throw ApiFailure.invalidRequest();
    }
    return parsed;
  }

  private static SessionView view(SessionRow session, List<AccountSummary> accounts) {
    String activeId = Objects.toString(session.activeAccountId(), null);
    AccountSummary active =
        accounts.stream().filter(account -> account.id().equals(activeId)).findFirst().orElse(null);
    return new SessionView(active, accounts, session.revision());
  }

  record ActiveCredential(String accountId, String provider, String credential) {
    @Override
    public String toString() {
      return "ActiveCredential[accountId=" + accountId + ", provider=" + provider + "]";
    }
  }
}
