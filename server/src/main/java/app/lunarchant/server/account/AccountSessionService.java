package app.lunarchant.server.account;

import static app.lunarchant.server.account.AccountSessionGuard.decimal;
import static app.lunarchant.server.account.AccountSessionGuard.matchRevisionAndAccount;
import static app.lunarchant.server.account.AccountSessionGuard.now;
import static app.lunarchant.server.account.AccountSessionGuard.tokenHash;

import app.lunarchant.server.ServiceProperties;
import app.lunarchant.server.account.SessionRepository.Binding;
import app.lunarchant.server.account.SessionRepository.Confirmation;
import app.lunarchant.server.account.SessionRepository.SessionRow;
import app.lunarchant.server.account.SessionRepository.StoredCredential;
import app.lunarchant.server.account.SessionRepository.UserState;
import app.lunarchant.server.internal.ApiFailure;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class AccountSessionService {
  private static final int SAVED_ACCOUNT_LIMIT = 8;
  private static final int MAX_ATTEMPTS = 3;
  private final SessionRepository repository;
  private final AccountSessionGuard guard;
  private final CredentialCipher cipher;
  private final Duration sessionTtl;
  private final TransactionTemplate transactions;

  AccountSessionService(
      SessionRepository repository,
      AccountSessionGuard guard,
      CredentialCipher cipher,
      ServiceProperties properties,
      PlatformTransactionManager transactionManager) {
    this.repository = repository;
    this.guard = guard;
    this.cipher = cipher;
    this.sessionTtl = properties.sessionTtl();
    this.transactions = new TransactionTemplate(transactionManager);
  }

  SessionView openSession(long userId, String token) {
    UserState user = repository.user(userId, true);
    LocalDateTime now = now();
    Long active = repository.latestAuthorized(userId).orElse(null);
    SessionRow session =
        repository.createSession(userId, tokenHash(token), active, now.plus(sessionTtl));
    if (active != null) repository.markUsed(active, now);
    return view(session, user, repository.accounts(userId));
  }

  SessionView session(String token) {
    for (int attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      Optional<SessionRow> current = guard.findSession(token);
      if (current.isEmpty()) return SessionView.VISITOR;
      SessionRow session = current.get();
      UserState user = repository.user(session.siteUserId(), false);
      List<AccountSummary> accounts = repository.accounts(user.id());
      if (guard.findSession(token).filter(session::equals).isPresent()
          && user.equals(repository.user(user.id(), false))) {
        return view(session, user, accounts);
      }
    }
    throw ApiFailure.accountChanged();
  }

  SessionView confirm(SessionHeaders headers, ConfirmSession input) {
    if (!input.providerUserId().equals(input.providerUserId().strip())
        || (input.provider().equals("kugou") && input.providerUserId().equals("legacy-kugou"))
        || input.expectedBindingRevision() < 0) {
      throw ApiFailure.invalidRequest();
    }
    for (int attempt = 1; ; attempt++) {
      try {
        return Objects.requireNonNull(transactions.execute(status -> confirmOnce(headers, input)));
      } catch (ConcurrencyFailureException | DuplicateKeyException failure) {
        if (attempt == MAX_ATTEMPTS) throw failure;
      }
    }
  }

  private SessionView confirmOnce(SessionHeaders headers, ConfirmSession input) {
    SessionRow session = guard.lockUserSession(headers.token(), true);
    UserState user = repository.user(session.siteUserId(), false);
    Optional<Confirmation> prior = repository.confirmation(input.attemptId());
    LocalDateTime now = now();
    if (prior.isPresent()) return replay(session, user, prior.get(), now);

    matchRevisionAndAccount(session, headers);
    if (user.bindingRevision() != input.expectedBindingRevision())
      throw ApiFailure.accountChanged();
    LocalDateTime expiry =
        LocalDateTime.ofInstant(input.attemptExpiresAt(), ZoneOffset.UTC)
            .truncatedTo(ChronoUnit.MILLIS);
    if (!expiry.isAfter(now)) throw ApiFailure.accountChanged();
    if (session.expiresAt().isBefore(expiry)) expiry = session.expiresAt();
    Long target = input.targetAccountId() == null ? null : accountId(input.targetAccountId());
    if (target != null) requireBinding(user.id(), target);

    long accountId = repository.upsertAccount(input, now);
    if (target != null && target != accountId) throw ApiFailure.platformAccountMismatch();
    Binding previous = repository.binding(accountId).orElse(null);
    if (previous != null && previous.userId() != user.id()) throw ApiFailure.platformAccountOwned();
    if ((previous == null || !previous.attached())
        && repository.bindingCount(user.id()) >= SAVED_ACCOUNT_LIMIT) {
      throw ApiFailure.platformAccountLimit();
    }

    long version =
        repository.saveBinding(
            user.id(),
            accountId,
            previous,
            cipher.encrypt(input.credential(), user.id(), accountId),
            cipher.keyVersion(),
            now);
    repository.invalidateActiveSessions(user.id(), accountId, false);
    SessionRow next;
    if (session.activeAccountId() == null) {
      next = repository.changeSession(session, accountId, null);
      repository.markUsed(accountId, now);
    } else {
      next = guard.findSession(headers.token()).orElseThrow(ApiFailure::sessionExpired);
    }
    repository.changeBindings(user.id());
    UserState updated = repository.user(user.id(), false);
    repository.saveConfirmation(
        input.attemptId(),
        new Confirmation(
            user.id(),
            next.id(),
            accountId,
            next.revision(),
            updated.bindingRevision(),
            version,
            expiry));
    return view(next, updated, repository.accounts(user.id()));
  }

  private SessionView replay(
      SessionRow session, UserState user, Confirmation receipt, LocalDateTime now) {
    if (receipt.userId() != user.id() || receipt.sessionId() != session.id()) {
      throw ApiFailure.accessDenied();
    }
    if (!receipt.expiresAt().isAfter(now)
        || receipt.sessionRevision() != session.revision()
        || receipt.bindingRevision() != user.bindingRevision()
        || repository
            .binding(receipt.accountId())
            .filter(
                binding ->
                    binding.userId() == user.id()
                        && binding.authorized()
                        && binding.version() == receipt.credentialVersion())
            .isEmpty()) {
      throw ApiFailure.accountChanged();
    }
    return view(session, user, repository.accounts(user.id()));
  }

  @Transactional
  public SessionView switchAccount(SessionHeaders headers, String targetId) {
    SessionRow session = guard.lockUserSession(headers.token(), false);
    matchRevisionAndAccount(session, headers);
    long accountId = accountId(targetId);
    Binding binding = requireBinding(session.siteUserId(), accountId);
    if (!Objects.equals(session.activeAccountId(), accountId)) {
      if (!binding.authorized()) throw ApiFailure.platformReauthRequired();
      session = repository.changeSession(session, accountId, null);
      repository.markUsed(accountId, now());
    }
    return currentView(session);
  }

  @Transactional
  public SessionView removeAccount(SessionHeaders headers, String targetId) {
    SessionRow session = guard.lockUserSession(headers.token(), true);
    matchRevisionAndAccount(session, headers);
    long accountId = accountId(targetId);
    Binding binding = requireBinding(session.siteUserId(), accountId);
    changeAuthorization(accountId, binding, "UNBOUND", true);
    return currentView(guard.findSession(headers.token()).orElseThrow(ApiFailure::sessionExpired));
  }

  @Transactional
  public void logout(SessionHeaders headers) {
    if (guard.findSession(headers.token()).isEmpty()) return;
    SessionRow session;
    try {
      session = guard.lockUserSession(headers.token(), false);
    } catch (ApiFailure failure) {
      // The token may have expired or been revoked while waiting for the user lock.
      if (guard.findSession(headers.token()).isEmpty()) return;
      throw failure;
    }
    repository.changeSession(session, null, now());
  }

  ActiveCredential activeCredential(SessionHeaders headers) {
    var active = guard.requireActiveAccount(headers);
    SessionRow session = guard.findSession(headers.token()).orElseThrow(ApiFailure::sessionExpired);
    Optional<StoredCredential> credential =
        repository.credential(session.siteUserId(), active.accountId());
    guard.requireActiveAccount(headers);
    StoredCredential stored = credential.orElseThrow(ApiFailure::platformReauthRequired);
    return new ActiveCredential(
        Long.toString(active.accountId()),
        stored.provider(),
        cipher.decrypt(
            stored.ciphertext(), stored.keyVersion(), session.siteUserId(), active.accountId()),
        Long.toString(stored.version()));
  }

  @Transactional
  public void expireCredential(SessionHeaders headers, String credentialVersion) {
    SessionRow session = guard.lockUserSession(headers.token(), true);
    matchRevisionAndAccount(session, headers);
    if (session.activeAccountId() == null) throw ApiFailure.platformAccountRequired();
    long accountId = session.activeAccountId();
    Binding binding = requireBinding(session.siteUserId(), accountId);
    if (binding.version() == decimal(credentialVersion) && binding.authorized()) {
      changeAuthorization(accountId, binding, "REAUTH_REQUIRED", false);
    }
  }

  private void changeAuthorization(long accountId, Binding binding, String status, boolean clear) {
    if (repository.clearCredential(accountId, binding, status, now())) {
      repository.invalidateActiveSessions(binding.userId(), accountId, clear);
      repository.changeBindings(binding.userId());
    }
  }

  private Binding requireBinding(long userId, long accountId) {
    return repository
        .binding(accountId)
        .filter(binding -> binding.userId() == userId && binding.attached())
        .orElseThrow(ApiFailure::accessDenied);
  }

  private static long accountId(String value) {
    long parsed = decimal(value);
    if (parsed == 0) throw ApiFailure.invalidRequest();
    return parsed;
  }

  private SessionView currentView(SessionRow session) {
    long userId = session.siteUserId();
    return view(session, repository.user(userId, false), repository.accounts(userId));
  }

  private static SessionView view(
      SessionRow session, UserState user, List<AccountSummary> accounts) {
    String activeId = Objects.toString(session.activeAccountId(), null);
    AccountSummary active =
        accounts.stream().filter(account -> account.id().equals(activeId)).findFirst().orElse(null);
    return new SessionView(
        new SessionView.SiteUser(Long.toString(user.id()), user.username()),
        active,
        accounts,
        session.revision(),
        user.bindingRevision());
  }

  record ActiveCredential(
      String accountId, String provider, String credential, String credentialVersion) {
    @Override
    public String toString() {
      return "ActiveCredential[accountId=" + accountId + ", provider=" + provider + "]";
    }
  }
}
