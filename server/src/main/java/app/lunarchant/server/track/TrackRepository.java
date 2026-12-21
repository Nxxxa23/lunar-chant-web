package app.lunarchant.server.track;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class TrackRepository {

  private static final TypeReference<List<String>> ARTISTS = new TypeReference<>() {};
  private static final TypeReference<Map<String, Object>> PROVIDER_DATA = new TypeReference<>() {};

  private final JdbcTemplate jdbc;
  private final JsonMapper json;

  TrackRepository(JdbcTemplate jdbc, JsonMapper json) {
    this.jdbc = jdbc;
    this.json = json;
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public long upsert(Track track, LocalDateTime now) {
    track.requireId(track.id());
    List<Long> ids =
        jdbc.queryForList(
            "SELECT id FROM lunarchant.track WITH (UPDLOCK, HOLDLOCK) WHERE public_id = ?",
            Long.class,
            track.id());
    String artists = json.writeValueAsString(track.artists());
    String providerData = json.writeValueAsString(track.providerData());
    if (ids.isEmpty()) {
      GeneratedKeyHolder keys = new GeneratedKeyHolder();
      JdbcClient.create(jdbc)
          .sql(
              """
              INSERT INTO lunarchant.track
                (public_id, provider, provider_track_key, title, artists_json, album, cover_url,
                 duration_ms, provider_data_json, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              """)
          .params(
              track.id(),
              track.provider(),
              track.providerTrackKey(),
              track.title(),
              artists,
              track.album(),
              track.coverUrl(),
              track.durationMs(),
              providerData,
              now)
          .update(keys, "id");
      return Objects.requireNonNull(keys.getKey()).longValue();
    }
    long id = ids.get(0);
    jdbc.update(
        """
        UPDATE lunarchant.track SET title = ?, artists_json = ?, album = ?, cover_url = ?,
          duration_ms = ?, provider_data_json = ?, updated_at = ? WHERE id = ?
        """,
        track.title(),
        artists,
        track.album(),
        track.coverUrl(),
        track.durationMs(),
        providerData,
        now,
        id);
    return id;
  }

  public Track mapTrack(ResultSet row) throws SQLException {
    return new Track(
        row.getString("public_id"),
        row.getString("provider"),
        row.getString("provider_track_key"),
        row.getString("title"),
        json.readValue(row.getString("artists_json"), ARTISTS),
        row.getString("album"),
        row.getString("cover_url"),
        row.getObject("duration_ms", Long.class),
        json.readValue(row.getString("provider_data_json"), PROVIDER_DATA));
  }
}
