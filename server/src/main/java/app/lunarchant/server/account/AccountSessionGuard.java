package app.lunarchant.server.account;

import app.lunarchant.server.account.SessionRepository.SessionRow;
import app.lunarchant.server.internal.ApiFailure;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.Optional;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountSessionGuard {

  private static final Pattern TOKEN = Pattern.compile("[!-~]{1,512}");
  private static final Pattern DECIMAL = Pattern.compile("[0-9]{1,19}");
  private final SessionRepository repository;

  AccountSessionGuard(SessionRepository repository) {
    this.repository = repository;
  }

  public SiteAccount requireSiteAccount(SessionHeaders headers) {
    return siteAccount(requireMatchingSession(headers));
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public SiteAccount lockSiteAccountForWrite(SessionHeaders headers) {
    SessionRow session = lockUserSession(headers.token());
    matchRevisionAndAccount(session, headers);
    return siteAccount(session);
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public void checkBindingRevision(long userId, String expected) {
    if (expected != null && repository.user(userId, false).bindingRevision() != decimal(expected))
      throw ApiFailure.accountChanged();
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public AccountSummary requireAuthorization(
      long userId, String provider, String accountId, String credentialVersion) {
    var binding =
        repository.accounts(userId).stream()
            .filter(item -> item.provider().equals(provider))
            .findFirst()
            .orElseThrow(ApiFailure::platformAccountRequired);
    if (!binding.id().equals(accountId) || !binding.credentialVersion().equals(credentialVersion))
      throw ApiFailure.accountChanged();
    if (!"AUTHORIZED".equals(binding.authorizationStatus()))
      throw ApiFailure.platformReauthRequired();
    return binding;
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public AccountSummary requireCurrentSource(
      long userId, String provider, String accountId, String credentialVersion) {
    return repository.accounts(userId).stream()
        .filter(
            binding ->
                binding.provider().equals(provider)
                    && binding.id().equals(accountId)
                    && binding.credentialVersion().equals(credentialVersion)
                    && "AUTHORIZED".equals(binding.authorizationStatus()))
        .findFirst()
        .orElseThrow(ApiFailure::accountChanged);
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public void lockAccountData(long accountId, boolean write) {
    repository.lockAccountData(accountId, write);
  }

  @Transactional(propagation = Propagation.MANDATORY)
  SessionRow lockUserSession(String token) {
    SessionRow initial = findSession(token).orElseThrow(ApiFailure::sessionExpired);
    repository.user(initial.siteUserId(), true);
    return repository
        .findSession(tokenHash(token), true)
        .filter(row -> row.validAt(now()))
        .orElseThrow(ApiFailure::sessionExpired);
  }

  Optional<SessionRow> findSession(String token) {
    if (token == null || !TOKEN.matcher(token).matches()) {
      return Optional.empty();
    }
    return repository
        .findSession(tokenHash(token), false)
        .filter(session -> session.validAt(now()));
  }

  static byte[] tokenHash(String token) {
    if (token == null || !TOKEN.matcher(token).matches()) {
      throw ApiFailure.sessionExpired();
    }
    try {
      return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
    } catch (NoSuchAlgorithmException failure) {
      throw new IllegalStateException("SHA-256 is unavailable.", failure);
    }
  }

  static long decimal(String value) {
    if (value == null || !DECIMAL.matcher(value).matches()) {
      throw ApiFailure.invalidRequest();
    }
    try {
      return Long.parseLong(value);
    } catch (NumberFormatException failure) {
      throw ApiFailure.invalidRequest();
    }
  }

  static LocalDateTime now() {
    return LocalDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MILLIS);
  }

  private SessionRow requireMatchingSession(SessionHeaders headers) {
    SessionRow session =
        repository
            .findSession(tokenHash(headers.token()), false)
            .filter(row -> row.validAt(now()))
            .orElseThrow(ApiFailure::sessionExpired);
    matchRevisionAndAccount(session, headers);
    return session;
  }

  static void matchRevisionAndAccount(SessionRow session, SessionHeaders headers) {
    long revision = decimal(headers.revision());
    String siteId = session.siteUserId().toString();
    if (revision != session.revision() || !Objects.equals(siteId, headers.accountId())) {
      throw ApiFailure.accountChanged();
    }
  }

  private SiteAccount siteAccount(SessionRow session) {
    return new SiteAccount(session.id(), session.siteUserId(), session.revision());
  }

  public record SiteAccount(long sessionId, long accountId, long revision) {}
}
