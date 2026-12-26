package app.lunarchant.server.track;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.LocalDateTime;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.jdbc.core.JdbcTemplate;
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
    // The catalog is shared. A stale copy in a user's queue must not overwrite another user's
    // metadata.
    return indexTracks(List.of(track), now).get(track.id());
  }

  /** Lock and write each distinct track once. Keep queries below SQL Server's parameter limit. */
  @Transactional(propagation = Propagation.MANDATORY)
  public Map<String, Long> indexTracks(List<Track> tracks, LocalDateTime now) {
    var byId = new TreeMap<String, Track>();
    for (var track : tracks) {
      track.requireId(track.id());
      byId.put(track.id(), track);
    }
    var ids = new HashMap<String, Long>();
    List<String> keys = List.copyOf(byId.keySet());
    for (int start = 0; start < keys.size(); start += 500) {
      List<String> part = keys.subList(start, Math.min(start + 500, keys.size()));
      String sql =
          "SELECT public_id,id FROM lunarchant.track WITH (UPDLOCK,HOLDLOCK) WHERE public_id IN ("
              + String.join(",", Collections.nCopies(part.size(), "?"))
              + ")";
      org.springframework.jdbc.core.RowCallbackHandler collect =
          row -> {
            ids.put(row.getString(1), row.getLong(2));
          };
      jdbc.query(sql, collect, part.toArray());
      var missing = part.stream().filter(id -> !ids.containsKey(id)).map(byId::get).toList();
      if (missing.isEmpty()) continue;
      jdbc.batchUpdate(
          """
      INSERT INTO lunarchant.track (public_id,provider,provider_track_key,title,artists_json,album,cover_url,duration_ms,provider_data_json,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)
      """,
          missing,
          500,
          (statement, track) -> {
            statement.setString(1, track.id());
            statement.setString(2, track.provider());
            statement.setString(3, track.providerTrackKey());
            statement.setString(4, track.title());
            statement.setString(5, json.writeValueAsString(track.artists()));
            statement.setString(6, track.album());
            statement.setString(7, track.coverUrl());
            statement.setObject(8, track.durationMs(), Types.BIGINT);
            statement.setString(9, json.writeValueAsString(track.providerData()));
            statement.setObject(10, now);
          });
      jdbc.query(sql, collect, part.toArray());
    }
    return ids;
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
