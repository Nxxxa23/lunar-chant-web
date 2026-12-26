package app.lunarchant.server.account;

import app.lunarchant.server.internal.ApiFailure;
import java.time.Duration;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.regex.Pattern;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class SiteAuthentication {
  private static final Pattern USERNAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_]{3,31}");
  private static final Pattern SESSION_TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
  private static final long WINDOW = Duration.ofMinutes(1).toNanos();
  private final Semaphore hashSlots = new Semaphore(4);
  private final Map<String, Integer> loginsByUser = new HashMap<>();
  private long windowStarted = System.nanoTime();
  private int loginCount;
  private int registrationCount;

  private final PasswordEncoder passwords = new Argon2PasswordEncoder(16, 32, 1, 19 * 1024, 2);
  private final String placeholderHash = passwords.encode(UUID.randomUUID().toString());
  private final SessionRepository repository;
  private final AccountSessionService sessions;
  private final TransactionTemplate transactions;

  SiteAuthentication(
      SessionRepository repository,
      AccountSessionService sessions,
      PlatformTransactionManager manager) {
    this.repository = repository;
    this.sessions = sessions;
    this.transactions = new TransactionTemplate(manager);
  }

  SessionView authenticate(
      boolean register, String existingToken, String newToken, Credentials input) {
    if (sessions.session(existingToken).user() != null) throw ApiFailure.alreadySignedIn();
    if (newToken == null
        || !SESSION_TOKEN.matcher(newToken).matches()
        || input.username() == null
        || !USERNAME.matcher(input.username()).matches()
        || input.password() == null
        || input.password().length() > 256) {
      throw ApiFailure.invalidRequest();
    }
    int codePoints = input.password().codePointCount(0, input.password().length());
    if (codePoints < 10
        || codePoints > 128
        || input
            .password()
            .codePoints()
            .anyMatch(
                value -> value >= Character.MIN_SURROGATE && value <= Character.MAX_SURROGATE)) {
      throw ApiFailure.invalidRequest();
    }
    String key = input.username().toLowerCase(Locale.ROOT);
    reserve(register, key);
    if (!hashSlots.tryAcquire()) throw ApiFailure.requestLimited(1);
    if (register) {
      String hash;
      try {
        hash = passwords.encode(input.password());
      } finally {
        hashSlots.release();
      }
      try {
        return Objects.requireNonNull(
            transactions.execute(
                status -> {
                  long userId = repository.createUser(input.username(), key, hash).id();
                  return sessions.openSession(userId, newToken);
                }));
      } catch (DuplicateKeyException failure) {
        if (repository.findUser(key).isPresent()) throw ApiFailure.usernameTaken();
        throw failure;
      }
    }

    long userId;
    try {
      var user = repository.findUser(key);
      boolean matches =
          passwords.matches(
              input.password(),
              user.map(SessionRepository.UserRow::passwordHash).orElse(placeholderHash));
      if (!matches || user.isEmpty()) throw ApiFailure.invalidCredentials();
      userId = user.get().id();
    } finally {
      hashSlots.release();
    }
    return Objects.requireNonNull(
        transactions.execute(status -> sessions.openSession(userId, newToken)));
  }

  private synchronized void reserve(boolean register, String key) {
    long elapsed = System.nanoTime() - windowStarted;
    if (elapsed >= WINDOW) {
      windowStarted = System.nanoTime();
      elapsed = 0;
      loginsByUser.clear();
      loginCount = 0;
      registrationCount = 0;
    }
    boolean limited =
        register
            ? registrationCount >= 30
            : loginCount >= 120 || loginsByUser.getOrDefault(key, 0) >= 10;
    if (limited) {
      throw ApiFailure.requestLimited((int) ((WINDOW - elapsed + 999_999_999) / 1_000_000_000));
    }
    if (register) {
      registrationCount++;
    } else {
      loginCount++;
      loginsByUser.merge(key, 1, Integer::sum);
    }
  }

  record Credentials(String username, String password) {
    @Override
    public String toString() {
      return "Credentials[]";
    }
  }
}
