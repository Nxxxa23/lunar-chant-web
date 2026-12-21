package app.lunarchant.server.history;

import app.lunarchant.server.account.AccountSessionGuard;
import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.history.HistoryModels.Day;
import app.lunarchant.server.history.HistoryModels.EventWrite;
import app.lunarchant.server.history.HistoryModels.Page;
import app.lunarchant.server.history.HistoryModels.SavedEvent;
import app.lunarchant.server.history.HistoryModels.Summary;
import app.lunarchant.server.history.HistoryModels.TrackStats;
import app.lunarchant.server.history.HistoryRepository.RecentRow;
import app.lunarchant.server.history.HistoryRepository.StoredEvent;
import app.lunarchant.server.internal.ApiFailure;
import app.lunarchant.server.track.TrackRepository;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.LongFunction;
import java.util.stream.IntStream;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class HistoryService {

  private static final int DEFAULT_LIMIT = 100;
  private static final int HEATMAP_DAYS = 371;
  private static final int WRITE_ATTEMPTS = 3;

  private final HistoryRepository repository;
  private final TrackRepository tracks;
  private final AccountSessionGuard guard;
  private final TransactionTemplate transactions;

  HistoryService(
      HistoryRepository repository,
      TrackRepository tracks,
      AccountSessionGuard guard,
      PlatformTransactionManager transactionManager) {
    this.repository = repository;
    this.tracks = tracks;
    this.guard = guard;
    this.transactions = new TransactionTemplate(transactionManager);
  }

  Page history(SessionHeaders headers, String cursorText, String limitText) {
    int limit = parseLimit(limitText);
    HistoryCursor cursor = cursorText == null ? null : HistoryCursor.parse(cursorText);
    return read(
        headers,
        accountId -> {
          List<RecentRow> rows = repository.recent(accountId, limit + 1, cursor);
          int size = Math.min(limit, rows.size());
          String nextCursor = rows.size() > limit ? rows.get(size - 1).cursor().encode() : null;
          return new Page(rows.subList(0, size).stream().map(RecentRow::item).toList(), nextCursor);
        });
  }

  Summary summary(SessionHeaders headers, String tz) {
    if (!ZoneId.getAvailableZoneIds().contains(tz)) {
      throw ApiFailure.invalidRequest();
    }
    ZoneId zone = ZoneId.of(tz);
    return read(
        headers,
        accountId -> {
          List<TrackStats> stats = repository.trackStats(accountId);
          long listenedMs = stats.stream().mapToLong(TrackStats::listenedMs).sum();
          long playCount = stats.stream().mapToLong(TrackStats::playCount).sum();
          List<TrackStats> topTracks = stats.stream().filter(row -> row.playCount() > 0).toList();

          Map<LocalDate, Integer> counts = new HashMap<>();
          repository
              .recentTimes(accountId)
              .forEach(time -> counts.merge(time.atZone(zone).toLocalDate(), 1, Integer::sum));
          LocalDate start = LocalDate.now(zone).minusDays(HEATMAP_DAYS - 1);
          List<Day> days =
              IntStream.range(0, HEATMAP_DAYS)
                  .mapToObj(start::plusDays)
                  .map(date -> new Day(date, counts.getOrDefault(date, 0)))
                  .toList();
          return new Summary(listenedMs, playCount, topTracks, days);
        });
  }

  SavedEvent write(SessionHeaders headers, String id, EventWrite input) {
    var event =
        new HistoryCursor(
            HistoryCursor.parsePlayedAt(input.playedAt()), HistoryCursor.parseEventId(id));
    input.track().requireId(input.track().id());
    if (input.seq() == 0 && input.listenedMs() != 0) {
      throw ApiFailure.invalidRequest();
    }
    for (int attempt = 1; ; attempt++) {
      try {
        return Objects.requireNonNull(
            transactions.execute(
                status -> {
                  long accountId = guard.lockActiveAccountForWrite(headers).accountId();
                  guard.lockAccountData(accountId, true);
                  var stored = repository.lockEvent(event.eventId());
                  return stored.isPresent()
                      ? advance(accountId, event, input, stored.get())
                      : start(accountId, event, input);
                }));
      } catch (ConcurrencyFailureException | DuplicateKeyException failure) {
        if (attempt >= WRITE_ATTEMPTS) {
          throw failure;
        }
      }
    }
  }

  private SavedEvent start(long accountId, HistoryCursor event, EventWrite input) {
    if (input.seq() != 0) {
      throw ApiFailure.invalidRequest();
    }
    long trackId = tracks.upsert(input.track(), LocalDateTime.now(ZoneOffset.UTC));
    repository.insertEvent(accountId, trackId, event);
    return new SavedEvent(event.eventId(), 0, false, 0);
  }

  private SavedEvent advance(
      long accountId, HistoryCursor event, EventWrite input, StoredEvent stored) {
    if (stored.accountId() != accountId) {
      throw ApiFailure.accountChanged();
    }
    if (!stored.trackId().equals(input.track().id())
        || !stored.playedAt().equals(event.playedAt())) {
      throw ApiFailure.invalidRequest();
    }
    SavedEvent accepted = stored.result();
    if (input.seq() <= accepted.seq() || input.listenedMs() < accepted.listenedMs()) {
      return accepted;
    }
    boolean counted =
        accepted.counted() || input.listenedMs() >= thresholdMs(input.track().durationMs());
    SavedEvent result = new SavedEvent(event.eventId(), input.listenedMs(), counted, input.seq());
    repository.advanceEvent(accountId, accepted.seq(), result);
    return result;
  }

  private static long thresholdMs(Long durationMs) {
    if (durationMs == null || durationMs == 0) {
      return 15_000;
    }
    // A quarter of the duration can be fractional, so the first qualifying millisecond rounds up.
    return Math.min(30_000, Math.max(12_000, (durationMs + 3) / 4));
  }

  private <T> T read(SessionHeaders headers, LongFunction<T> query) {
    long accountId = guard.requireActiveAccount(headers).accountId();
    T result =
        transactions.execute(
            status -> {
              guard.lockAccountData(accountId, false);
              return query.apply(accountId);
            });
    guard.requireActiveAccount(headers);
    return Objects.requireNonNull(result);
  }

  private static int parseLimit(String limit) {
    if (limit == null) {
      return DEFAULT_LIMIT;
    }
    if (!limit.matches("[1-9][0-9]{0,2}")) {
      throw ApiFailure.invalidRequest();
    }
    int value = Integer.parseInt(limit);
    if (value > HistoryRepository.MAX_RECENT) {
      throw ApiFailure.invalidRequest();
    }
    return value;
  }
}
