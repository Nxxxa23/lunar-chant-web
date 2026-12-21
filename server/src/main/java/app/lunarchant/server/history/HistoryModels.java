package app.lunarchant.server.history;

import app.lunarchant.server.track.Track;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

final class HistoryModels {

  private HistoryModels() {}

  record EventWrite(
      @NotNull @Valid Track track,
      @NotNull String playedAt,
      @NotNull @PositiveOrZero @Max(9007199254740991L) Long listenedMs,
      @NotNull @PositiveOrZero Integer seq) {}

  record SavedEvent(UUID eventId, long listenedMs, boolean counted, int seq) {}

  record Item(Track track, Instant playedAt) {}

  record Page(List<Item> items, String nextCursor) {}

  record TrackStats(Track track, long playCount, long listenedMs) {}

  record Day(LocalDate date, int count) {}

  record Summary(long listenedMs, long playCount, List<TrackStats> topTracks, List<Day> days) {}
}
