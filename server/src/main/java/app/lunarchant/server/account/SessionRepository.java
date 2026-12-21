package app.lunarchant.server.account;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.OptimisticLockingFailureException;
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
    // Sessions belong to individual browsers, while library and history data are shared by account.
    String hints = write ? "XLOCK, HOLDLOCK, ROWLOCK" : "HOLDLOCK, ROWLOCK";
    return jdbc.queryForObject(
        "SELECT provider FROM lunarchant.music_account WITH (" + hints + ") WHERE id = ?",
        String.class,
        accountId);
  }

  Optional<SessionRow> findSession(byte[] tokenHash, boolean lock) {
    // Keep the session/key-range lock until the caller's write transaction commits.
    String table =
        lock ? "lunarchant.web_session WITH (UPDLOCK, HOLDLOCK)" : "lunarchant.web_session";
    return jdbc
        .query(
            "SELECT id, active_account_id, revision, expires_at, revoked_at FROM "
                + table
                + " WHERE token_hash = ?",
            (rs, row) ->
                new SessionRow(
                    rs.getLong("id"),
                    rs.getObject("active_account_id", Long.class),
                    rs.getLong("revision"),
                    rs.getObject("expires_at", LocalDateTime.class),
                    rs.getObject("revoked_at", LocalDateTime.class)),
            tokenHash)
        .stream()
        .findFirst();
  }

  SessionRow createSession(byte[] tokenHash, LocalDateTime expiresAt) {
    long id =
        insertId(
            "INSERT INTO lunarchant.web_session (token_hash, expires_at) VALUES (?, ?)",
            tokenHash,
            expiresAt);
    return new SessionRow(id, null, 0, expiresAt, null);
  }

  Optional<Confirmation> lockConfirmation(UUID attemptId) {
    return jdbc
        .query(
            """
        SELECT session_id, expires_at, session_view_json
        FROM lunarchant.auth_confirmation WITH (UPDLOCK, HOLDLOCK)
        WHERE attempt_id = ?
        """,
            (rs, row) ->
                new Confirmation(
                    rs.getLong("session_id"),
                    rs.getObject("expires_at", LocalDateTime.class),
                    rs.getString("session_view_json")),
            attemptId.toString())
        .stream()
        .findFirst();
  }

  void saveConfirmation(
      UUID attemptId, SessionRow session, long accountId, String sessionViewJson) {
    jdbc.update(
        """
        INSERT INTO lunarchant.auth_confirmation (attempt_id, session_id, account_id, expires_at, session_view_json)
        VALUES (?, ?, ?, ?, ?)
        """,
        attemptId.toString(),
        session.id(),
        accountId,
        session.expiresAt(),
        sessionViewJson);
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

  void saveAssociation(
      long sessionId,
      long accountId,
      byte[] encrypted,
      int version,
      long revision,
      LocalDateTime now) {
    int updated =
        jdbc.update(
            """
        UPDATE lunarchant.session_account
        SET credential_ciphertext = ?, credential_key_version = ?, last_used_revision = ?, updated_at = ?
        WHERE session_id = ? AND account_id = ?
        """,
            encrypted,
            version,
            revision,
            now,
            sessionId,
            accountId);
    if (updated == 0) {
      jdbc.update(
          """
          INSERT INTO lunarchant.session_account
            (session_id, account_id, credential_ciphertext, credential_key_version, last_used_revision, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          """,
          sessionId,
          accountId,
          encrypted,
          version,
          revision,
          now);
    }
  }

  List<AccountSummary> accounts(long sessionId) {
    return jdbc.query(
        """
        SELECT a.id, a.provider, a.provider_user_id, a.nickname, a.avatar_url, a.vip
        FROM lunarchant.session_account sa JOIN lunarchant.music_account a ON a.id = sa.account_id
        WHERE sa.session_id = ?
        ORDER BY sa.last_used_revision DESC, sa.updated_at DESC, a.id
        """,
        (rs, row) ->
            new AccountSummary(
                Long.toString(rs.getLong("id")),
                rs.getString("provider"),
                rs.getString("provider_user_id"),
                rs.getString("nickname"),
                rs.getString("avatar_url"),
                rs.getBoolean("vip")),
        sessionId);
  }

  boolean useAssociation(long sessionId, long accountId, long revision) {
    return jdbc.update(
            """
        UPDATE lunarchant.session_account SET last_used_revision = ? WHERE session_id = ? AND account_id = ?
        """,
            revision,
            sessionId,
            accountId)
        == 1;
  }

  boolean removeAssociation(long sessionId, long accountId) {
    return jdbc.update(
            "DELETE FROM lunarchant.session_account WHERE session_id = ? AND account_id = ?",
            sessionId,
            accountId)
        == 1;
  }

  void removeAssociations(long sessionId) {
    jdbc.update("DELETE FROM lunarchant.session_account WHERE session_id = ?", sessionId);
  }

  SessionRow changeSession(SessionRow session, Long activeId, LocalDateTime revokedAt) {
    long revision = session.revision() + 1;
    int updated =
        jdbc.update(
            """
        UPDATE lunarchant.web_session SET active_account_id = ?, revision = ?, revoked_at = ?
        WHERE id = ? AND revision = ?
        """,
            activeId,
            revision,
            revokedAt,
            session.id(),
            session.revision());
    if (updated != 1) {
      throw new OptimisticLockingFailureException("The session revision changed.");
    }
    return new SessionRow(session.id(), activeId, revision, session.expiresAt(), revokedAt);
  }

  Optional<StoredCredential> credential(long sessionId, long accountId) {
    return jdbc
        .query(
            """
        SELECT a.provider, sa.credential_ciphertext, sa.credential_key_version
        FROM lunarchant.session_account sa JOIN lunarchant.music_account a ON a.id = sa.account_id
        WHERE sa.session_id = ? AND sa.account_id = ?
        """,
            (rs, row) ->
                new StoredCredential(
                    rs.getString("provider"),
                    rs.getBytes("credential_ciphertext"),
                    rs.getInt("credential_key_version")),
            sessionId,
            accountId)
        .stream()
        .findFirst();
  }

  private long insertId(String sql, Object... values) {
    GeneratedKeyHolder keys = new GeneratedKeyHolder();
    JdbcClient.create(jdbc).sql(sql).params(values).update(keys, "id");
    return Objects.requireNonNull(keys.getKey()).longValue();
  }

  record Confirmation(long sessionId, LocalDateTime expiresAt, String sessionViewJson) {}

  record StoredCredential(String provider, byte[] ciphertext, int keyVersion) {}

  record SessionRow(
      long id,
      Long activeAccountId,
      long revision,
      LocalDateTime expiresAt,
      LocalDateTime revokedAt) {

    boolean validAt(LocalDateTime now) {
      return revokedAt == null && expiresAt.isAfter(now);
    }
  }
}
