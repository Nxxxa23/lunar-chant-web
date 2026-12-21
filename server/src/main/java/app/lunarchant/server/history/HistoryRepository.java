package app.lunarchant.server.history;

import app.lunarchant.server.history.HistoryModels.Item;
import app.lunarchant.server.history.HistoryModels.SavedEvent;
import app.lunarchant.server.history.HistoryModels.TrackStats;
import app.lunarchant.server.track.TrackRepository;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
class HistoryRepository {

  static final int MAX_RECENT = 500;
  private static final String RECENT =
      """
      WITH tracks_by_recency AS (
        SELECT track_id, played_at, event_id,
          ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY played_at DESC, event_id DESC) AS position
        FROM lunarchant.play_event
        WHERE account_id = ?
      ),
      recent AS (
        SELECT TOP (?) track_id, played_at, event_id
        FROM tracks_by_recency
        WHERE position = 1
        ORDER BY played_at DESC, event_id DESC
      )
      """;
  private static final String OLDER_THAN_CURSOR =
      """
       WHERE r.played_at < ?
         OR (r.played_at = ? AND r.event_id < CAST(? AS uniqueidentifier))
      """;

  private final JdbcTemplate jdbc;
  private final TrackRepository tracks;

  HistoryRepository(JdbcTemplate jdbc, TrackRepository tracks) {
    this.jdbc = jdbc;
    this.tracks = tracks;
  }

  Optional<StoredEvent> lockEvent(UUID id) {
    return jdbc
        .query(
            """
            SELECT e.account_id, e.played_at, e.listened_ms, e.counted, e.seq, t.public_id
            FROM lunarchant.play_event e WITH (UPDLOCK, HOLDLOCK)
            JOIN lunarchant.track t ON t.id = e.track_id
            WHERE e.event_id = CAST(? AS uniqueidentifier)
            """,
            (row, index) ->
                new StoredEvent(
                    row.getLong("account_id"),
                    row.getString("public_id"),
                    row.getObject("played_at", LocalDateTime.class),
                    new SavedEvent(
                        id,
                        row.getLong("listened_ms"),
                        row.getBoolean("counted"),
                        row.getInt("seq"))),
            id.toString())
        .stream()
        .findFirst();
  }

  void insertEvent(long accountId, long trackId, HistoryCursor event) {
    jdbc.update(
        """
        INSERT INTO lunarchant.play_event (account_id, event_id, track_id, played_at, listened_ms, seq)
        VALUES (?, CAST(? AS uniqueidentifier), ?, ?, 0, 0)
        """,
        accountId,
        event.eventId().toString(),
        trackId,
        event.playedAt());
  }

  void advanceEvent(long accountId, int previousSeq, SavedEvent event) {
    int updated =
        jdbc.update(
            """
            UPDATE lunarchant.play_event SET listened_ms = ?, counted = ?, seq = ?
            WHERE account_id = ? AND event_id = CAST(? AS uniqueidentifier) AND seq = ?
            """,
            event.listenedMs(),
            event.counted(),
            event.seq(),
            accountId,
            event.eventId().toString(),
            previousSeq);
    if (updated != 1) {
      throw new ConcurrencyFailureException("Play event advanced concurrently.");
    }
  }

  List<RecentRow> recent(long accountId, int limit, HistoryCursor cursor) {
    String sql =
        RECENT
            + """
              SELECT TOP (?) r.played_at, r.event_id, t.public_id, t.provider, t.provider_track_key,
                t.title, t.artists_json, t.album, t.cover_url, t.duration_ms, t.provider_data_json
              FROM recent r
              JOIN lunarchant.track t ON t.id = r.track_id
              """
            + (cursor == null ? "" : OLDER_THAN_CURSOR)
            + " ORDER BY r.played_at DESC, r.event_id DESC";
    Object[] arguments =
        cursor == null
            ? new Object[] {accountId, MAX_RECENT, limit}
            : new Object[] {
              accountId,
              MAX_RECENT,
              limit,
              cursor.playedAt(),
              cursor.playedAt(),
              cursor.eventId().toString()
            };
    return jdbc.query(
        sql,
        (row, index) -> {
          LocalDateTime playedAt = row.getObject("played_at", LocalDateTime.class);
          return new RecentRow(
              new Item(tracks.mapTrack(row), playedAt.toInstant(ZoneOffset.UTC)),
              new HistoryCursor(playedAt, UUID.fromString(row.getString("event_id"))));
        },
        arguments);
  }

  List<Instant> recentTimes(long accountId) {
    return jdbc.query(
        RECENT + "SELECT played_at FROM recent",
        (row, index) -> row.getObject("played_at", LocalDateTime.class).toInstant(ZoneOffset.UTC),
        accountId,
        MAX_RECENT);
  }

  List<TrackStats> trackStats(long accountId) {
    return jdbc.query(
        """
        WITH track_totals AS (
          SELECT track_id, SUM(listened_ms) AS listened_ms, SUM(CAST(counted AS bigint)) AS play_count,
            MIN(CASE WHEN counted = 1 THEN played_at END) AS first_counted_play
          FROM lunarchant.play_event
          WHERE account_id = ?
          GROUP BY track_id
        )
        SELECT agg.listened_ms, agg.play_count, t.public_id, t.provider, t.provider_track_key,
          t.title, t.artists_json, t.album, t.cover_url, t.duration_ms, t.provider_data_json
        FROM track_totals agg
        LEFT JOIN lunarchant.track t ON t.id = agg.track_id AND agg.play_count > 0
        ORDER BY agg.play_count DESC, agg.first_counted_play, agg.track_id
        """,
        (row, index) -> {
          long count = row.getLong("play_count");
          return new TrackStats(
              count == 0 ? null : tracks.mapTrack(row), count, row.getLong("listened_ms"));
        },
        accountId);
  }

  record StoredEvent(long accountId, String trackId, LocalDateTime playedAt, SavedEvent result) {}

  record RecentRow(Item item, HistoryCursor cursor) {}
}
