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

  public ActiveAccount requireActiveAccount(SessionHeaders headers) {
    SessionRow session = requireMatchingSession(headers, false);
    ActiveAccount active = activeAccount(session);
    requireMatchingSession(headers, false);
    return active;
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public ActiveAccount lockActiveAccountForWrite(SessionHeaders headers) {
    return activeAccount(requireMatchingSession(headers, true));
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public String lockAccountData(long accountId, boolean write) {
    return repository.lockAccountData(accountId, write);
  }

  @Transactional(propagation = Propagation.MANDATORY)
  SessionRow lockUserSession(String token, boolean allSessions) {
    SessionRow initial = findSession(token).orElseThrow(ApiFailure::sessionExpired);
    repository.user(initial.siteUserId(), true);
    if (allSessions) repository.lockUserSessions(initial.siteUserId());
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

  private SessionRow requireMatchingSession(SessionHeaders headers, boolean lock) {
    SessionRow session =
        repository
            .findSession(tokenHash(headers.token()), lock)
            .filter(row -> row.validAt(now()))
            .orElseThrow(ApiFailure::sessionExpired);
    matchRevisionAndAccount(session, headers);
    return session;
  }

  static void matchRevisionAndAccount(SessionRow session, SessionHeaders headers) {
    long revision = decimal(headers.revision());
    String activeId =
        session.activeAccountId() == null ? null : session.activeAccountId().toString();
    if (revision != session.revision() || !Objects.equals(activeId, headers.accountId())) {
      throw ApiFailure.accountChanged();
    }
  }

  private ActiveAccount activeAccount(SessionRow session) {
    if (session.activeAccountId() == null) {
      throw ApiFailure.platformAccountRequired();
    }
    repository
        .binding(session.activeAccountId())
        .filter(binding -> binding.userId() == session.siteUserId() && binding.attached())
        .orElseThrow(ApiFailure::accountChanged);
    return new ActiveAccount(session.id(), session.activeAccountId(), session.revision());
  }

  public record ActiveAccount(long sessionId, long accountId, long revision) {}
}
