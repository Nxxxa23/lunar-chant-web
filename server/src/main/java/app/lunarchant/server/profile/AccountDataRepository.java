package app.lunarchant.server.profile;

import app.lunarchant.server.internal.ApiFailure;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Repository
class AccountDataRepository {

  private final JdbcTemplate jdbc;
  private final JsonMapper json;

  AccountDataRepository(JdbcTemplate jdbc, JsonMapper json) {
    this.jdbc = jdbc;
    this.json = json;
  }

  Snapshot snapshot(long accountId, SnapshotKind kind) {
    return jdbc
        .query(
            "SELECT version, snapshot_json FROM " + kind.table + " WHERE account_id = ?",
            (rs, row) ->
                new Snapshot(rs.getLong("version"), json.readTree(rs.getString("snapshot_json"))),
            accountId)
        .stream()
        .findFirst()
        .orElse(new Snapshot(0, null));
  }

  void saveSnapshot(long accountId, SnapshotKind kind, Snapshot snapshot) {
    String data = json.writeValueAsString(snapshot.data());
    if (snapshot.version() == 1) {
      try {
        jdbc.update(
            "INSERT INTO " + kind.table + " (account_id, version, snapshot_json) VALUES (?, ?, ?)",
            accountId,
            snapshot.version(),
            data);
      } catch (DuplicateKeyException failure) {
        throw ApiFailure.stateVersionConflict();
      }
      return;
    }
    int updated =
        jdbc.update(
            "UPDATE "
                + kind.table
                + " SET snapshot_json = ?, version = ?, updated_at = ? WHERE account_id = ? AND version = ?",
            data,
            snapshot.version(),
            LocalDateTime.now(ZoneOffset.UTC),
            accountId,
            snapshot.version() - 1);
    if (updated == 0) throw ApiFailure.stateVersionConflict();
  }

  ProfileRow profile(long accountId) {
    return jdbc.queryForObject(
        """
        SELECT a.nickname AS platform_nickname, a.avatar_url, p.nickname, p.avatar_asset_id
        FROM lunarchant.music_account a LEFT JOIN lunarchant.account_profile p ON p.account_id = a.id
        WHERE a.id = ?
        """,
        (rs, row) ->
            new ProfileRow(
                rs.getString("platform_nickname"),
                rs.getString("avatar_url"),
                rs.getString("nickname"),
                rs.getString("avatar_asset_id")),
        accountId);
  }

  void saveProfile(long accountId, String nickname, String avatarId) {
    if (jdbc.update(
            "UPDATE lunarchant.account_profile SET nickname = ?, avatar_asset_id = ? WHERE account_id = ?",
            nickname,
            avatarId,
            accountId)
        == 0) {
      jdbc.update(
          "INSERT INTO lunarchant.account_profile (account_id, nickname, avatar_asset_id) VALUES (?, ?, ?)",
          accountId,
          nickname,
          avatarId);
    }
  }

  Optional<String> assetKind(long accountId, String id) {
    return jdbc
        .query(
            "SELECT kind FROM lunarchant.asset WHERE account_id = ? AND id = ?",
            (rs, row) -> rs.getString(1),
            accountId,
            id)
        .stream()
        .findFirst();
  }

  Optional<Asset> asset(long accountId, String id) {
    return jdbc
        .query(
            "SELECT mime_type, content FROM lunarchant.asset WHERE account_id = ? AND id = ?",
            (rs, row) -> new Asset(rs.getString(1), rs.getBytes(2)),
            accountId,
            id)
        .stream()
        .findFirst();
  }

  void insertAsset(long accountId, String id, String kind, String mimeType, byte[] content) {
    jdbc.update(
        """
        INSERT INTO lunarchant.asset (id, account_id, kind, mime_type, byte_size, content)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        id,
        accountId,
        kind,
        mimeType,
        content.length,
        content);
  }

  enum SnapshotKind {
    PLAYBACK("lunarchant.playback_state"),
    SETTINGS("lunarchant.account_settings"),
    UI("lunarchant.account_ui_state");

    private final String table;

    SnapshotKind(String table) {
      this.table = table;
    }
  }

  record Snapshot(long version, JsonNode data) {}

  record ProfileRow(
      String platformNickname, String platformAvatarUrl, String nickname, String avatarId) {}

  record Asset(String mimeType, byte[] content) {
    Asset {
      content = content.clone();
    }

    @Override
    public byte[] content() {
      return content.clone();
    }
  }
}
