package app.lunarchant.server.history;

import app.lunarchant.server.account.AccountSessionGuard;
import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.history.HistoryModels.Day;
import app.lunarchant.server.history.HistoryModels.EventWrite;
import app.lunarchant.server.history.HistoryModels.Page;
import app.lunarchant.server.history.HistoryModels.SavedEvent;
import app.lunarchant.server.history.HistoryModels.Summary;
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

  private static final int DEFAULT_LIMIT = 50;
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

  Summary summary(SessionHeaders headers, String tz, String provider) {
    if (!ZoneId.getAvailableZoneIds().contains(tz)
        || !List.of("netease", "kugou", "qq").contains(provider)) {
      throw ApiFailure.invalidRequest();
    }
    ZoneId zone = ZoneId.of(tz);
    return read(
        headers,
        accountId -> {
          var totals = repository.totals(accountId);
          var topTracks = repository.trackStats(accountId, provider);
          Map<LocalDate, Integer> counts = new HashMap<>();
          LocalDate start = LocalDate.now(zone).minusDays(HEATMAP_DAYS - 1);
          LocalDateTime from =
              LocalDateTime.ofInstant(start.atStartOfDay(zone).toInstant(), ZoneOffset.UTC);
          LocalDateTime until =
              LocalDateTime.ofInstant(
                  start.plusDays(HEATMAP_DAYS).atStartOfDay(zone).toInstant(), ZoneOffset.UTC);
          repository.countedTimes(
              accountId,
              from,
              until,
              time -> counts.merge(time.atZone(zone).toLocalDate(), 1, Integer::sum));
          List<Day> days =
              IntStream.range(0, HEATMAP_DAYS)
                  .mapToObj(start::plusDays)
                  .map(date -> new Day(date, counts.getOrDefault(date, 0)))
                  .toList();
          return new Summary(totals.listenedMs(), totals.playCount(), topTracks, days);
        });
  }

  SavedEvent write(SessionHeaders headers, String id, EventWrite input) {
    var event =
        new HistoryCursor(
            HistoryCursor.parsePlayedAt(input.playedAt()), HistoryCursor.parseEventId(id));
    input.track().requireId(input.track().id());
    if (input.seq() == 0
        && (input.listenedMs() != 0
            || input.accountId() == null
            || input.credentialVersion() == null)) {
      throw ApiFailure.invalidRequest();
    }
    for (int attempt = 1; ; attempt++) {
      try {
        return Objects.requireNonNull(
            transactions.execute(
                status -> {
                  long accountId = guard.lockSiteAccountForWrite(headers).accountId();
                  guard.lockAccountData(accountId, true);
                  var source =
                      input.seq() == 0
                          ? guard.requireCurrentSource(
                              accountId,
                              input.track().provider(),
                              input.accountId(),
                              input.credentialVersion())
                          : null;
                  var stored = repository.lockEvent(event.eventId());
                  return stored.isPresent()
                      ? advance(accountId, event, input, stored.get())
                      : start(accountId, event, input, source);
                }));
      } catch (ConcurrencyFailureException | DuplicateKeyException failure) {
        if (attempt >= WRITE_ATTEMPTS) {
          throw failure;
        }
      }
    }
  }

  private SavedEvent start(
      long accountId,
      HistoryCursor event,
      EventWrite input,
      app.lunarchant.server.account.AccountSummary source) {
    if (source == null) {
      throw ApiFailure.invalidRequest();
    }
    long trackId = tracks.upsert(input.track(), LocalDateTime.now(ZoneOffset.UTC));
    repository.insertEvent(
        accountId, trackId, event, source, thresholdMs(input.track().durationMs()));
    return new SavedEvent(event.eventId(), 0, false, 0);
  }

  private SavedEvent advance(
      long accountId, HistoryCursor event, EventWrite input, StoredEvent stored) {
    if (stored.accountId() != accountId
        || (input.seq() == 0
            && (!stored.sourceId().equals(input.accountId())
                || !stored.credentialVersion().equals(input.credentialVersion())))) {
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
    boolean counted = accepted.counted() || input.listenedMs() >= stored.thresholdMs();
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
    long accountId = guard.requireSiteAccount(headers).accountId();
    T result =
        transactions.execute(
            status -> {
              guard.lockAccountData(accountId, false);
              return query.apply(accountId);
            });
    guard.requireSiteAccount(headers);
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
    if (value > 500) {
      throw ApiFailure.invalidRequest();
    }
    return value;
  }
}
