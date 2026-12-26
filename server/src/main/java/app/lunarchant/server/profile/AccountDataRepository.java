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

  Snapshot settings(long accountId) {
    return jdbc
        .query(
            "SELECT version, snapshot_json FROM lunarchant.account_settings WHERE account_id = ?",
            (rs, row) ->
                new Snapshot(rs.getLong("version"), json.readTree(rs.getString("snapshot_json"))),
            accountId)
        .stream()
        .findFirst()
        .orElse(new Snapshot(0, null));
  }

  void saveSettings(long accountId, Snapshot snapshot) {
    String data = json.writeValueAsString(snapshot.data());
    if (snapshot.version() == 1) {
      try {
        jdbc.update(
            "INSERT INTO lunarchant.account_settings (account_id, version, snapshot_json) VALUES (?, ?, ?)",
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
            "UPDATE lunarchant.account_settings SET snapshot_json = ?, version = ?, updated_at = ? WHERE account_id = ? AND version = ?",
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
        SELECT a.username,p.nickname,p.avatar_asset_id,p.avatar_original_asset_id,p.avatar_crop
        FROM lunarchant.site_user a LEFT JOIN lunarchant.account_profile p ON p.account_id = a.id
        WHERE a.id = ?
        """,
        (rs, row) ->
            new ProfileRow(
                rs.getString("username"),
                rs.getString("nickname"),
                rs.getString("avatar_asset_id"),
                rs.getString("avatar_original_asset_id"),
                rs.getString("avatar_crop") == null
                    ? null
                    : json.readTree(rs.getString("avatar_crop"))),
        accountId);
  }

  void saveProfile(
      long accountId, String nickname, String avatarId, String originalId, JsonNode crop) {
    String parameters = crop == null ? null : json.writeValueAsString(crop);
    if (jdbc.update(
            """
       UPDATE lunarchant.account_profile SET nickname = ?, avatar_asset_id = ?, avatar_original_asset_id = ?, avatar_crop = ? WHERE account_id = ?
       """,
            nickname,
            avatarId,
            originalId,
            parameters,
            accountId)
        == 0) {
      jdbc.update(
          """
         INSERT INTO lunarchant.account_profile(account_id,nickname,avatar_asset_id,avatar_original_asset_id,avatar_crop) VALUES (?,?,?,?,?)
         """,
          accountId,
          nickname,
          avatarId,
          originalId,
          parameters);
    }
  }

  void removeAsset(long accountId, String id) {
    jdbc.update("DELETE FROM lunarchant.asset WHERE account_id = ? AND id = ?", accountId, id);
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

  record Snapshot(long version, JsonNode data) {}

  record ProfileRow(
      String username, String nickname, String avatarId, String originalId, JsonNode crop) {}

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
