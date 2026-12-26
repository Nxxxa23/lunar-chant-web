package app.lunarchant.server.playlist;

import app.lunarchant.server.internal.ApiFailure;
import app.lunarchant.server.playlist.PlaylistModels.ImportReceipt;
import app.lunarchant.server.playlist.PlaylistModels.Member;
import app.lunarchant.server.playlist.PlaylistModels.Origin;
import app.lunarchant.server.playlist.PlaylistModels.PlatformPlaylist;
import app.lunarchant.server.playlist.PlaylistModels.Playlist;
import app.lunarchant.server.playlist.PlaylistModels.SavedMember;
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

  List<Playlist> playlists(long accountId, Long playlistId) {
    String filter = playlistId == null ? "" : " AND p.id = ?";
    return jdbc.query(
        """
        SELECT p.id, p.provider AS playlist_provider, p.provider_playlist_id, p.provider_owner_user_id,
          p.global_collection_id, p.title AS playlist_title, p.description, p.cover_url AS playlist_cover,
          p.synced_at, m.id AS member_id, m.provider_entry_id, m.origin,
        """
            + TRACK_COLUMNS
            + """

        FROM lunarchant.site_playlist p
        LEFT JOIN lunarchant.playlist_member m ON m.playlist_id = p.id
        LEFT JOIN lunarchant.track t ON t.id = m.track_id
        WHERE p.account_id = ?
        """
            + filter
            + " ORDER BY p.id DESC, m.sort_order",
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
                      new SavedMember(
                          rows.getString("member_id"),
                          tracks.mapTrack(rows),
                          rows.getString("provider_entry_id"),
                          Origin.valueOf(rows.getString("origin"))));
            }
          }
          return List.copyOf(result.values());
        },
        playlistId == null ? new Object[] {accountId} : new Object[] {accountId, playlistId});
  }

  Optional<Long> receipt(long user, ImportReceipt input) {
    return jdbc
        .queryForList(
            """
    SELECT playlist_id FROM lunarchant.playlist_import WHERE account_id=? AND request_id=? AND provider=? AND provider_playlist_id=?
    """,
            Long.class,
            user,
            input.requestId().toString(),
            input.provider(),
            input.providerPlaylistId())
        .stream()
        .findFirst();
  }

  void recordImport(long user, ImportReceipt input, long id) {
    jdbc.update(
        "INSERT INTO lunarchant.playlist_import(account_id,request_id,provider,provider_playlist_id,playlist_id) VALUES (?,?,?,?,?)",
        user,
        input.requestId().toString(),
        input.provider(),
        input.providerPlaylistId(),
        id);
  }

  String availableTitle(long user, String title, long exceptId) {
    String base = title.strip();
    var used =
        new java.util.HashSet<>(
            jdbc.queryForList(
                "SELECT title FROM lunarchant.site_playlist WHERE account_id=? AND id<>?",
                String.class,
                user,
                exceptId));
    if (!used.contains(base)) return base;
    for (long i = 2; ; i++) {
      String suffix = "（" + i + "）";
      int end = Math.min(base.length(), 510 - suffix.length());
      if (Character.isHighSurrogate(base.charAt(end - 1))) end--;
      String candidate = base.substring(0, end) + suffix;
      if (!used.contains(candidate)) return candidate;
    }
  }

  void rename(long user, long id, String title) {
    if (jdbc.update(
            "UPDATE lunarchant.site_playlist SET title=? WHERE account_id=? AND id=?",
            availableTitle(user, title, id),
            user,
            id)
        != 1) throw ApiFailure.notFound();
  }

  long savePlaylist(long accountId, PlatformPlaylist playlist, LocalDateTime syncedAt) {
    GeneratedKeyHolder keys = new GeneratedKeyHolder();
    client
        .sql(
            """
            INSERT INTO lunarchant.site_playlist
              (account_id, provider, provider_playlist_id, provider_owner_user_id, global_collection_id,
               title, description, cover_url, synced_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """)
        .params(
            accountId,
            playlist.provider(),
            playlist.providerPlaylistId(),
            playlist.providerOwnerUserId(),
            playlist.globalCollectionId(),
            availableTitle(accountId, playlist.title(), 0),
            playlist.description(),
            playlist.coverUrl(),
            syncedAt)
        .update(keys, "id");
    return Objects.requireNonNull(keys.getKey()).longValue();
  }

  void deletePlaylist(long accountId, long playlistId) {
    jdbc.update(
        "DELETE FROM lunarchant.site_playlist WHERE account_id = ? AND id = ?",
        accountId,
        playlistId);
  }

  void insertMembers(long playlistId, List<Member> members, Map<String, Long> trackIds) {
    insertMembers(playlistId, members, trackIds, 0);
  }

  void appendMembers(long playlistId, List<Member> members, Map<String, Long> trackIds) {
    long start =
        jdbc.queryForObject(
            "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM lunarchant.playlist_member WHERE playlist_id = ?",
            Long.class,
            playlistId);
    insertMembers(playlistId, members, trackIds, start);
  }

  private void insertMembers(
      long playlistId, List<Member> members, Map<String, Long> trackIds, long order) {
    if (members.isEmpty()) {
      return;
    }
    var batch =
        client
            .sql(
                """
        INSERT INTO lunarchant.playlist_member (playlist_id, sort_order, track_id, provider_entry_id, origin)
        VALUES (?, ?, ?, ?, ?)
        """)
            .batch();
    for (Member member : members) {
      long position = order++;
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
            "SELECT id FROM lunarchant.site_playlist WHERE account_id = ? AND id = ?",
            Long.class,
            accountId,
            playlistId)
        .isEmpty();
  }

  void appendLocalMember(long playlistId, long trackId) {
    jdbc.update(
        """
        INSERT INTO lunarchant.playlist_member (playlist_id, sort_order, track_id, origin)
        SELECT ?, COALESCE((SELECT MAX(sort_order) + 1 FROM lunarchant.playlist_member WHERE playlist_id = ?), 0), ?, 'LOCAL'
        """,
        playlistId,
        playlistId,
        trackId);
  }

  void removeMember(long playlistId, long memberId) {
    if (jdbc.update(
            "DELETE FROM lunarchant.playlist_member WHERE playlist_id=? AND id=?",
            playlistId,
            memberId)
        != 1) throw ApiFailure.notFound();
  }

  void indexMembers(long accountId, long playlistId, LocalDateTime now, boolean favorite) {
    jdbc.update(
        """
    INSERT INTO lunarchant.account_track (account_id,track_id,updated_at)
    SELECT ?,m.track_id,? FROM lunarchant.playlist_member m
    WHERE m.playlist_id=? AND NOT EXISTS (SELECT 1 FROM lunarchant.account_track a WHERE a.account_id=? AND a.track_id=m.track_id)
    GROUP BY m.track_id ORDER BY MIN(m.sort_order)
    """,
        accountId,
        now,
        playlistId,
        accountId);
    if (favorite)
      jdbc.update(
          """
    INSERT INTO lunarchant.account_favorite(account_id,track_id)
    SELECT ?,m.track_id FROM lunarchant.playlist_member m
    WHERE m.playlist_id=? AND NOT EXISTS (SELECT 1 FROM lunarchant.account_favorite f WHERE f.account_id=? AND f.track_id=m.track_id)
    GROUP BY m.track_id ORDER BY MIN(m.sort_order) DESC
    """,
          accountId,
          playlistId,
          accountId);
  }

  List<Track> favoriteTracks(long accountId) {
    return jdbc.query(
        "SELECT "
            + TRACK_COLUMNS
            + " FROM lunarchant.account_favorite f JOIN lunarchant.track t ON t.id=f.track_id WHERE f.account_id=? ORDER BY f.sort_order DESC",
        (row, index) -> tracks.mapTrack(row),
        accountId);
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
        WHERE f.account_id = ? ORDER BY f.sort_order DESC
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
}
