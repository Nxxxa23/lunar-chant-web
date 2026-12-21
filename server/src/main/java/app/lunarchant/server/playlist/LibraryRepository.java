package app.lunarchant.server.playlist;

import app.lunarchant.server.playlist.PlaylistModels.Member;
import app.lunarchant.server.playlist.PlaylistModels.Origin;
import app.lunarchant.server.playlist.PlaylistModels.PlatformPlaylist;
import app.lunarchant.server.playlist.PlaylistModels.Playlist;
import app.lunarchant.server.track.Track;
import app.lunarchant.server.track.TrackRepository;
import java.sql.Types;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

@Repository
class LibraryRepository {

  private static final String TRACK_COLUMNS =
      "t.public_id, t.provider, t.provider_track_key, t.title, t.artists_json, t.album, "
          + "t.cover_url, t.duration_ms, t.provider_data_json";
  private final JdbcTemplate jdbc;
  private final JdbcClient client;
  private final TrackRepository tracks;

  LibraryRepository(JdbcTemplate jdbc, TrackRepository tracks) {
    this.jdbc = jdbc;
    this.client = JdbcClient.create(jdbc);
    this.tracks = tracks;
  }

  String lockAccount(long accountId, boolean write) {
    // Session locks only serialize requests from the same browser. Cloud data is shared by account.
    String hints = write ? "XLOCK, HOLDLOCK, ROWLOCK" : "HOLDLOCK, ROWLOCK";
    return jdbc.queryForObject(
        "SELECT provider FROM lunarchant.music_account WITH (" + hints + ") WHERE id = ?",
        String.class,
        accountId);
  }

  List<Playlist> playlists(long accountId, Long playlistId) {
    String filter = playlistId == null ? "" : " AND p.id = ?";
    return jdbc.query(
        """
        SELECT p.id, p.provider AS playlist_provider, p.provider_playlist_id, p.provider_owner_user_id,
          p.global_collection_id, p.title AS playlist_title, p.description, p.cover_url AS playlist_cover,
          p.synced_at, m.provider_entry_id, m.origin,
        """
            + TRACK_COLUMNS
            + """

        FROM lunarchant.playlist_snapshot p
        LEFT JOIN lunarchant.playlist_item m ON m.playlist_id = p.id
        LEFT JOIN lunarchant.track t ON t.id = m.track_id
        WHERE p.account_id = ?
        """
            + filter
            + " ORDER BY p.sort_order, p.id, m.sort_order",
        rows -> {
          Map<Long, Playlist> result = new LinkedHashMap<>();
          while (rows.next()) {
            long id = rows.getLong("id");
            Playlist playlist = result.get(id);
            if (playlist == null) {
              playlist =
                  new Playlist(
                      Long.toString(id),
                      rows.getString("playlist_provider"),
                      rows.getString("provider_playlist_id"),
                      rows.getString("provider_owner_user_id"),
                      rows.getString("global_collection_id"),
                      rows.getString("playlist_title"),
                      rows.getString("description"),
                      rows.getString("playlist_cover"),
                      new ArrayList<>(),
                      rows.getObject("synced_at", LocalDateTime.class).toInstant(ZoneOffset.UTC));
              result.put(id, playlist);
            }
            if (rows.getString("origin") != null) {
              playlist
                  .members()
                  .add(
                      new Member(
                          tracks.mapTrack(rows),
                          rows.getString("provider_entry_id"),
                          Origin.valueOf(rows.getString("origin"))));
            }
          }
          return List.copyOf(result.values());
        },
        playlistId == null ? new Object[] {accountId} : new Object[] {accountId, playlistId});
  }

  Map<String, SavedPlaylist> snapshotKeys(long accountId) {
    return jdbc.query(
        "SELECT provider_playlist_id, id, sort_order FROM lunarchant.playlist_snapshot WHERE account_id = ?",
        rows -> {
          Map<String, SavedPlaylist> keys = new LinkedHashMap<>();
          while (rows.next()) {
            keys.put(rows.getString(1), new SavedPlaylist(rows.getLong(2), rows.getLong(3)));
          }
          return keys;
        },
        accountId);
  }

  long savePlaylist(
      long accountId,
      SavedPlaylist previous,
      PlatformPlaylist playlist,
      long order,
      LocalDateTime syncedAt) {
    if (previous != null) {
      jdbc.update(
          """
          UPDATE lunarchant.playlist_snapshot SET provider_owner_user_id = ?, global_collection_id = ?,
            title = ?, description = ?, cover_url = ?, sort_order = ?, synced_at = ?, version = version + 1
          WHERE account_id = ? AND id = ?
          """,
          playlist.providerOwnerUserId(),
          playlist.globalCollectionId(),
          playlist.title(),
          playlist.description(),
          playlist.coverUrl(),
          order,
          syncedAt,
          accountId,
          previous.id());
      return previous.id();
    }

    GeneratedKeyHolder keys = new GeneratedKeyHolder();
    client
        .sql(
            """
            INSERT INTO lunarchant.playlist_snapshot
              (account_id, provider, provider_playlist_id, provider_owner_user_id, global_collection_id,
               title, description, cover_url, sort_order, version, synced_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """)
        .params(
            accountId,
            playlist.provider(),
            playlist.providerPlaylistId(),
            playlist.providerOwnerUserId(),
            playlist.globalCollectionId(),
            playlist.title(),
            playlist.description(),
            playlist.coverUrl(),
            order,
            syncedAt)
        .update(keys, "id");
    return Objects.requireNonNull(keys.getKey()).longValue();
  }

  void deletePlaylist(long accountId, long playlistId) {
    jdbc.update(
        "DELETE FROM lunarchant.playlist_snapshot WHERE account_id = ? AND id = ?",
        accountId,
        playlistId);
  }

  void replaceMembers(long playlistId, List<Member> members, Map<String, Long> trackIds) {
    jdbc.update("DELETE FROM lunarchant.playlist_item WHERE playlist_id = ?", playlistId);
    if (members.isEmpty()) {
      return;
    }
    var batch =
        client
            .sql(
                """
        INSERT INTO lunarchant.playlist_item (playlist_id, sort_order, track_id, provider_entry_id, origin)
        VALUES (?, ?, ?, ?, ?)
        """)
            .batch();
    int order = 0;
    for (Member member : members) {
      int position = order++;
      batch.entry(
          row ->
              row.param(1, playlistId)
                  .param(2, position)
                  .param(3, trackIds.get(member.track().id()))
                  .param(4, member.providerEntryId(), Types.NVARCHAR)
                  .param(5, member.origin().name()));
    }
    batch.update();
  }

  boolean ownsPlaylist(long accountId, long playlistId) {
    return !jdbc.queryForList(
            "SELECT id FROM lunarchant.playlist_snapshot WHERE account_id = ? AND id = ?",
            Long.class,
            accountId,
            playlistId)
        .isEmpty();
  }

  void appendLocalMember(long accountId, long playlistId, long trackId) {
    int inserted =
        jdbc.update(
            """
        INSERT INTO lunarchant.playlist_item (playlist_id, sort_order, track_id, origin)
        SELECT ?, COALESCE((SELECT MAX(sort_order) + 1 FROM lunarchant.playlist_item WHERE playlist_id = ?), 0), ?, 'LOCAL'
        WHERE NOT EXISTS (SELECT 1 FROM lunarchant.playlist_item WHERE playlist_id = ? AND track_id = ?)
        """,
            playlistId,
            playlistId,
            trackId,
            playlistId,
            trackId);
    if (inserted != 0) {
      jdbc.update(
          "UPDATE lunarchant.playlist_snapshot SET version = version + 1 WHERE account_id = ? AND id = ?",
          accountId,
          playlistId);
    }
  }

  List<Track> library(long accountId) {
    return jdbc.query(
        "SELECT "
            + TRACK_COLUMNS
            + """

        FROM lunarchant.account_track a JOIN lunarchant.track t ON t.id = a.track_id
        WHERE a.account_id = ? ORDER BY a.sort_order
        """,
        (row, index) -> tracks.mapTrack(row),
        accountId);
  }

  Optional<Long> libraryTrackId(long accountId, String publicId) {
    return jdbc
        .queryForList(
            """
        SELECT a.track_id FROM lunarchant.account_track a JOIN lunarchant.track t ON t.id = a.track_id
        WHERE a.account_id = ? AND t.public_id = ?
        """,
            Long.class,
            accountId,
            publicId)
        .stream()
        .findFirst();
  }

  void saveLibraryTrack(long accountId, long trackId, LocalDateTime now) {
    if (jdbc.update(
            "UPDATE lunarchant.account_track SET updated_at = ? WHERE account_id = ? AND track_id = ?",
            now,
            accountId,
            trackId)
        == 0) {
      jdbc.update(
          "INSERT INTO lunarchant.account_track (account_id, track_id, updated_at) VALUES (?, ?, ?)",
          accountId,
          trackId,
          now);
    }
  }

  List<String> favorites(long accountId) {
    return jdbc.queryForList(
        """
        SELECT t.public_id FROM lunarchant.account_favorite f JOIN lunarchant.track t ON t.id = f.track_id
        WHERE f.account_id = ? ORDER BY f.sort_order
        """,
        String.class,
        accountId);
  }

  void setFavorite(long accountId, long trackId, boolean present) {
    if (present) {
      jdbc.update(
          """
          INSERT INTO lunarchant.account_favorite (account_id, track_id)
          SELECT ?, ? WHERE NOT EXISTS (
              SELECT 1 FROM lunarchant.account_favorite WHERE account_id = ? AND track_id = ?)
          """,
          accountId,
          trackId,
          accountId,
          trackId);
    } else {
      jdbc.update(
          "DELETE FROM lunarchant.account_favorite WHERE account_id = ? AND track_id = ?",
          accountId,
          trackId);
    }
  }

  void replaceFavorites(long accountId, List<Long> trackIds) {
    jdbc.update("DELETE FROM lunarchant.account_favorite WHERE account_id = ?", accountId);
    if (trackIds.isEmpty()) {
      return;
    }
    var batch =
        client
            .sql("INSERT INTO lunarchant.account_favorite (account_id, track_id) VALUES (?, ?)")
            .batch();
    trackIds.forEach(trackId -> batch.entry(List.of(accountId, trackId)));
    batch.update();
  }

  record SavedPlaylist(long id, long sortOrder) {}
}
