package app.lunarchant.server.account;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

@Repository
class SessionRepository {
  private final JdbcTemplate jdbc;

  SessionRepository(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  String lockAccountData(long accountId, boolean write) {
    String hints = write ? "XLOCK, HOLDLOCK, ROWLOCK" : "HOLDLOCK, ROWLOCK";
    return jdbc.queryForObject(
        "SELECT provider FROM lunarchant.music_account WITH (" + hints + ") WHERE id = ?",
        String.class,
        accountId);
  }

  Optional<SessionRow> findSession(byte[] tokenHash, boolean lock) {
    String table =
        lock ? "lunarchant.web_session WITH (UPDLOCK, HOLDLOCK)" : "lunarchant.web_session";
    return jdbc
        .query(
            "SELECT id, site_user_id, active_account_id, revision, expires_at, revoked_at FROM "
                + table
                + " WHERE token_hash = ?",
            (rs, row) ->
                new SessionRow(
                    rs.getLong("id"),
                    rs.getObject("site_user_id", Long.class),
                    rs.getObject("active_account_id", Long.class),
                    rs.getLong("revision"),
                    rs.getObject("expires_at", LocalDateTime.class),
                    rs.getObject("revoked_at", LocalDateTime.class)),
            tokenHash)
        .stream()
        .findFirst();
  }

  SessionRow createSession(long userId, byte[] tokenHash, Long activeId, LocalDateTime expiresAt) {
    long revision = nextRevision();
    long id =
        insertId(
            """
        INSERT INTO lunarchant.web_session (site_user_id, token_hash, active_account_id, revision, expires_at)
        VALUES (?, ?, ?, ?, ?)
        """,
            userId,
            tokenHash,
            activeId,
            revision,
            expiresAt);
    return new SessionRow(id, userId, activeId, revision, expiresAt, null);
  }

  SessionRow changeSession(SessionRow session, Long activeId, LocalDateTime revokedAt) {
    long revision = nextRevision();
    jdbc.update(
        """
        UPDATE lunarchant.web_session SET active_account_id = ?, revision = ?, revoked_at = ?
        WHERE id = ?
        """,
        activeId,
        revision,
        revokedAt,
        session.id());
    return new SessionRow(
        session.id(), session.siteUserId(), activeId, revision, session.expiresAt(), revokedAt);
  }

  void lockUserSessions(long userId) {
    // Read a column outside the user/active index to lock the rows used by business writes.
    jdbc.queryForList(
        """
        SELECT token_hash FROM lunarchant.web_session WITH (UPDLOCK, ROWLOCK)
        WHERE site_user_id = ? AND revoked_at IS NULL AND expires_at > ?
        """,
        byte[].class,
        userId,
        AccountSessionGuard.now());
  }

  void invalidateActiveSessions(long userId, long accountId, boolean clear) {
    String selection = clear ? "active_account_id = NULL, " : "";
    jdbc.update(
        "UPDATE lunarchant.web_session SET "
            + selection
            + """
            revision = NEXT VALUE FOR lunarchant.session_revision_seq
            WHERE site_user_id = ? AND active_account_id = ? AND revoked_at IS NULL
              AND expires_at > ?
            """,
        userId,
        accountId,
        AccountSessionGuard.now());
  }

  private long nextRevision() {
    return Objects.requireNonNull(
        jdbc.queryForObject("SELECT NEXT VALUE FOR lunarchant.session_revision_seq", Long.class));
  }

  Optional<UserRow> findUser(String key) {
    return jdbc
        .query(
            """
        SELECT id, username, password_hash, binding_revision
        FROM lunarchant.site_user WHERE username_key = ?
        """,
            (rs, row) ->
                new UserRow(
                    rs.getLong("id"),
                    rs.getString("username"),
                    rs.getString("password_hash"),
                    rs.getLong("binding_revision")),
            key)
        .stream()
        .findFirst();
  }

  UserRow createUser(String username, String key, String hash) {
    long id =
        insertId(
            """
        INSERT INTO lunarchant.site_user (username, username_key, password_hash) VALUES (?, ?, ?)
        """,
            username,
            key,
            hash);
    return new UserRow(id, username, hash, 0);
  }

  UserState user(long userId, boolean lock) {
    String table = lock ? "lunarchant.site_user WITH (UPDLOCK, ROWLOCK)" : "lunarchant.site_user";
    return jdbc.queryForObject(
        "SELECT username, binding_revision FROM " + table + " WHERE id = ?",
        (rs, row) ->
            new UserState(userId, rs.getString("username"), rs.getLong("binding_revision")),
        userId);
  }

  void changeBindings(long userId) {
    jdbc.update(
        "UPDATE lunarchant.site_user SET binding_revision = binding_revision + 1 WHERE id = ?",
        userId);
  }

  Optional<Confirmation> confirmation(UUID attemptId) {
    return jdbc
        .query(
            """
        SELECT site_user_id, session_id, account_id, session_revision, binding_revision,
          credential_version, expires_at
        FROM lunarchant.platform_binding_confirmation WHERE attempt_id = ?
        """,
            (rs, row) ->
                new Confirmation(
                    rs.getLong("site_user_id"),
                    rs.getLong("session_id"),
                    rs.getLong("account_id"),
                    rs.getLong("session_revision"),
                    rs.getLong("binding_revision"),
                    rs.getLong("credential_version"),
                    rs.getObject("expires_at", LocalDateTime.class)),
            attemptId.toString())
        .stream()
        .findFirst();
  }

  void saveConfirmation(UUID attemptId, Confirmation receipt) {
    jdbc.update(
        """
        INSERT INTO lunarchant.platform_binding_confirmation
          (attempt_id, site_user_id, session_id, account_id, session_revision,
           binding_revision, credential_version, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        attemptId.toString(),
        receipt.userId(),
        receipt.sessionId(),
        receipt.accountId(),
        receipt.sessionRevision(),
        receipt.bindingRevision(),
        receipt.credentialVersion(),
        receipt.expiresAt());
  }

  long upsertAccount(ConfirmSession input, LocalDateTime now) {
    List<Long> ids =
        jdbc.queryForList(
            """
        SELECT id FROM lunarchant.music_account WITH (UPDLOCK, HOLDLOCK)
        WHERE provider = ? AND provider_user_id = ?
        """,
            Long.class,
            input.provider(),
            input.providerUserId());
    if (ids.isEmpty()) {
      return insertId(
          """
          INSERT INTO lunarchant.music_account (provider, provider_user_id, nickname, avatar_url, vip)
          VALUES (?, ?, ?, ?, ?)
          """,
          input.provider(),
          input.providerUserId(),
          input.nickname(),
          input.avatarUrl(),
          input.vip());
    }
    long id = ids.get(0);
    jdbc.update(
        """
        UPDATE lunarchant.music_account SET nickname = ?, avatar_url = ?, vip = ?, updated_at = ? WHERE id = ?
        """,
        input.nickname(),
        input.avatarUrl(),
        input.vip(),
        now,
        id);
    return id;
  }

  Optional<Binding> binding(long accountId) {
    return jdbc
        .query(
            """
        SELECT site_user_id, authorization_status, credential_version
        FROM lunarchant.platform_binding WHERE account_id = ?
        """,
            (rs, row) ->
                new Binding(
                    rs.getLong("site_user_id"),
                    rs.getString("authorization_status"),
                    rs.getLong("credential_version")),
            accountId)
        .stream()
        .findFirst();
  }

  int bindingCount(long userId) {
    return Objects.requireNonNull(
        jdbc.queryForObject(
            """
        SELECT COUNT(*) FROM lunarchant.platform_binding
        WHERE site_user_id = ? AND authorization_status <> 'UNBOUND'
        """,
            Integer.class,
            userId));
  }

  Optional<Long> latestAuthorized(long userId) {
    return jdbc
        .queryForList(
            """
        SELECT TOP 1 account_id FROM lunarchant.platform_binding
        WHERE site_user_id = ? AND authorization_status = 'AUTHORIZED'
        ORDER BY CASE WHEN last_used_at IS NULL THEN 1 ELSE 0 END, last_used_at DESC, account_id
        """,
            Long.class,
            userId)
        .stream()
        .findFirst();
  }

  long saveBinding(
      long userId,
      long accountId,
      Binding previous,
      byte[] encrypted,
      int keyVersion,
      LocalDateTime now) {
    if (previous == null) {
      jdbc.update(
          """
          INSERT INTO lunarchant.platform_binding
            (account_id, site_user_id, authorization_status, credential_ciphertext,
             credential_key_version, credential_version, bound_at, updated_at)
          VALUES (?, ?, 'AUTHORIZED', ?, ?, 1, ?, ?)
          """,
          accountId,
          userId,
          encrypted,
          keyVersion,
          now,
          now);
      return 1;
    }
    jdbc.update(
        """
        UPDATE lunarchant.platform_binding
        SET authorization_status = 'AUTHORIZED', credential_ciphertext = ?, credential_key_version = ?,
          credential_version = credential_version + 1, updated_at = ?,
          bound_at = CASE WHEN authorization_status = 'UNBOUND' THEN ? ELSE bound_at END
        WHERE account_id = ?
        """,
        encrypted,
        keyVersion,
        now,
        now,
        accountId);
    return previous.version() + 1;
  }

  void markUsed(long accountId, LocalDateTime now) {
    jdbc.update(
        "UPDATE lunarchant.platform_binding SET last_used_at = ? WHERE account_id = ?",
        now,
        accountId);
  }

  boolean clearCredential(long accountId, Binding binding, String status, LocalDateTime now) {
    return jdbc.update(
            """
        UPDATE lunarchant.platform_binding SET authorization_status = ?, credential_ciphertext = NULL,
          credential_key_version = NULL, credential_version = credential_version + 1, updated_at = ?
        WHERE account_id = ? AND site_user_id = ? AND credential_version = ?
        """,
            status,
            now,
            accountId,
            binding.userId(),
            binding.version())
        == 1;
  }

  List<AccountSummary> accounts(long userId) {
    return jdbc.query(
        """
        SELECT a.id, a.provider, a.provider_user_id, a.nickname, a.avatar_url, a.vip,
          b.authorization_status
        FROM lunarchant.platform_binding b JOIN lunarchant.music_account a ON a.id = b.account_id
        WHERE b.site_user_id = ? AND b.authorization_status <> 'UNBOUND'
        ORDER BY a.provider, a.id
        """,
        (rs, row) ->
            new AccountSummary(
                Long.toString(rs.getLong("id")),
                rs.getString("provider"),
                rs.getString("provider_user_id"),
                rs.getString("nickname"),
                rs.getString("avatar_url"),
                rs.getBoolean("vip"),
                rs.getString("authorization_status")),
        userId);
  }

  Optional<StoredCredential> credential(long userId, long accountId) {
    return jdbc
        .query(
            """
        SELECT a.provider, b.credential_ciphertext, b.credential_key_version, b.credential_version
        FROM lunarchant.platform_binding b JOIN lunarchant.music_account a ON a.id = b.account_id
        WHERE b.site_user_id = ? AND b.account_id = ? AND b.authorization_status = 'AUTHORIZED'
        """,
            (rs, row) ->
                new StoredCredential(
                    rs.getString("provider"),
                    rs.getBytes("credential_ciphertext"),
                    rs.getInt("credential_key_version"),
                    rs.getLong("credential_version")),
            userId,
            accountId)
        .stream()
        .findFirst();
  }

  private long insertId(String sql, Object... values) {
    GeneratedKeyHolder keys = new GeneratedKeyHolder();
    JdbcClient.create(jdbc).sql(sql).params(values).update(keys, "id");
    return Objects.requireNonNull(keys.getKey()).longValue();
  }

  record Binding(long userId, String status, long version) {
    boolean attached() {
      return !status.equals("UNBOUND");
    }

    boolean authorized() {
      return status.equals("AUTHORIZED");
    }
  }

  record UserRow(long id, String username, String passwordHash, long bindingRevision) {
    @Override
    public String toString() {
      return "UserRow[id=" + id + "]";
    }
  }

  record UserState(long id, String username, long bindingRevision) {}

  record Confirmation(
      long userId,
      long sessionId,
      long accountId,
      long sessionRevision,
      long bindingRevision,
      long credentialVersion,
      LocalDateTime expiresAt) {}

  record StoredCredential(String provider, byte[] ciphertext, int keyVersion, long version) {}

  record SessionRow(
      long id,
      Long siteUserId,
      Long activeAccountId,
      long revision,
      LocalDateTime expiresAt,
      LocalDateTime revokedAt) {
    boolean validAt(LocalDateTime now) {
      return siteUserId != null && revokedAt == null && expiresAt.isAfter(now);
    }
  }
}
