package app.lunarchant.server.history;

import app.lunarchant.server.account.AccountSummary;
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
import java.util.function.Consumer;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
class HistoryRepository {

  private static final String OLDER_THAN_CURSOR =
      """
       AND (r.played_at < ?
         OR (r.played_at = ? AND r.event_id < CAST(? AS uniqueidentifier)))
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
            SELECT e.account_id, e.played_at, e.listened_ms, e.counted, e.seq, e.threshold_ms,e.source_account_id,e.credential_version,t.public_id
            FROM lunarchant.play_event e WITH (UPDLOCK, HOLDLOCK)
            JOIN lunarchant.track t ON t.id = e.track_id
            WHERE e.event_id = CAST(? AS uniqueidentifier)
            """,
            (row, index) ->
                new StoredEvent(
                    row.getLong("account_id"),
                    row.getString("public_id"),
                    row.getObject("played_at", LocalDateTime.class),
                    row.getInt("threshold_ms"),
                    row.getString("source_account_id"),
                    row.getString("credential_version"),
                    new SavedEvent(
                        id,
                        row.getLong("listened_ms"),
                        row.getBoolean("counted"),
                        row.getInt("seq"))),
            id.toString())
        .stream()
        .findFirst();
  }

  void insertEvent(
      long accountId, long trackId, HistoryCursor event, AccountSummary binding, long threshold) {
    jdbc.update(
        """
        INSERT INTO lunarchant.play_event
          (account_id,event_id,track_id,played_at,listened_ms,seq,source_account_id,
           source_provider,source_user_id,source_name,credential_version,threshold_ms)
        VALUES (?, CAST(? AS uniqueidentifier), ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)
        """,
        accountId,
        event.eventId().toString(),
        trackId,
        event.playedAt(),
        Long.parseLong(binding.id()),
        binding.provider(),
        binding.providerUserId(),
        binding.nickname().isBlank() ? binding.providerUserId() : binding.nickname(),
        Long.parseLong(binding.credentialVersion()),
        threshold);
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
        """
              SELECT TOP (?) r.played_at, r.event_id, r.source_name, t.public_id, t.provider, t.provider_track_key,
                t.title, t.artists_json, t.album, t.cover_url, t.duration_ms, t.provider_data_json
              FROM lunarchant.play_event r
              JOIN lunarchant.track t ON t.id = r.track_id
              WHERE r.account_id = ?
              """
            + (cursor == null ? "" : OLDER_THAN_CURSOR)
            + " ORDER BY r.played_at DESC, r.event_id DESC";
    Object[] arguments =
        cursor == null
            ? new Object[] {limit, accountId}
            : new Object[] {
              limit, accountId, cursor.playedAt(), cursor.playedAt(), cursor.eventId().toString()
            };
    return jdbc.query(
        sql,
        (row, index) -> {
          LocalDateTime playedAt = row.getObject("played_at", LocalDateTime.class);
          UUID eventId = UUID.fromString(row.getString("event_id"));
          return new RecentRow(
              new Item(
                  eventId,
                  tracks.mapTrack(row),
                  playedAt.toInstant(ZoneOffset.UTC),
                  row.getString("source_name")),
              new HistoryCursor(playedAt, eventId));
        },
        arguments);
  }

  void countedTimes(
      long accountId, LocalDateTime from, LocalDateTime until, Consumer<Instant> visit) {
    jdbc.query(
        """
      SELECT played_at FROM lunarchant.play_event
      WHERE account_id=? AND counted=1 AND played_at>=? AND played_at<?
      """,
        row -> {
          visit.accept(row.getObject(1, LocalDateTime.class).toInstant(ZoneOffset.UTC));
        },
        accountId,
        from,
        until);
  }

  Totals totals(long accountId) {
    return jdbc.queryForObject(
        """
       SELECT SUM(listened_ms), SUM(CAST(counted AS bigint))
       FROM lunarchant.play_event WHERE account_id=?
       """,
        (row, index) -> new Totals(row.getLong(1), row.getLong(2)),
        accountId);
  }

  List<TrackStats> trackStats(long accountId, String provider) {
    return jdbc.query(
        """
        WITH track_totals AS (
          SELECT track_id, SUM(listened_ms) AS listened_ms, SUM(CAST(counted AS bigint)) AS play_count,
            MIN(CASE WHEN counted = 1 THEN played_at END) AS first_counted_play
          FROM lunarchant.play_event
          WHERE account_id = ? AND source_provider=?
          GROUP BY track_id
        )
        SELECT agg.listened_ms, agg.play_count, t.public_id, t.provider, t.provider_track_key,
          t.title, t.artists_json, t.album, t.cover_url, t.duration_ms, t.provider_data_json
        FROM track_totals agg
        JOIN lunarchant.track t ON t.id = agg.track_id WHERE agg.play_count > 0
        ORDER BY agg.play_count DESC, agg.first_counted_play, agg.track_id
        """,
        (row, index) ->
            new TrackStats(
                tracks.mapTrack(row), row.getLong("play_count"), row.getLong("listened_ms")),
        accountId,
        provider);
  }

  record Totals(long listenedMs, long playCount) {}

  record StoredEvent(
      long accountId,
      String trackId,
      LocalDateTime playedAt,
      int thresholdMs,
      String sourceId,
      String credentialVersion,
      SavedEvent result) {}

  record RecentRow(Item item, HistoryCursor cursor) {}
}
