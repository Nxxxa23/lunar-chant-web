package app.lunarchant.server.history;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import app.lunarchant.server.AccountTestClient;
import app.lunarchant.server.SqlServerTestSchema;
import app.lunarchant.server.history.HistoryModels.EventWrite;
import app.lunarchant.server.history.HistoryModels.Item;
import app.lunarchant.server.history.HistoryModels.Page;
import app.lunarchant.server.history.HistoryModels.SavedEvent;
import app.lunarchant.server.history.HistoryModels.Summary;
import app.lunarchant.server.history.HistoryModels.TrackStats;
import app.lunarchant.server.track.Track;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a08;MODE=MSSQLServer",
      "app.internal-token=a08-internal-test-token",
      "app.credential-key=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="
    })
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class HistoryTests {

  private static final String BASE = "/internal/v1/history";
  private static final String TOKEN = "Bearer a08-internal-test-token";
  private static final String PLAYED_AT = "2026-12-21T08:00:00.123Z";

  @Autowired private DataSource dataSource;
  @Autowired private MockMvc mvc;
  @Autowired private JsonMapper json;

  @BeforeAll
  void createSchema() throws Exception {
    SqlServerTestSchema.migrate(
        dataSource,
        "V1__account_session_and_track.sql",
        "V2__session_confirmation_and_account_order.sql",
        "V3__account_library_and_playlist_snapshots.sql",
        "V4__play_history.sql",
        "V6__site_users_and_platform_bindings.sql",
        "V7__site_ownership.sql",
        "V12__play_event_source.sql");
  }

  @Test
  void startsRecentAtFirstPlayingAndKeepsAcceptedSequenceDurationAndCountMonotonic()
      throws Exception {
    Scope scope = login();
    Track played = track("101", 120_000L);
    Track libraryOnly = track("102", 120_000L);
    mvc.perform(
            body(
                put("/internal/v1/favorites/" + libraryOnly.id()),
                scope,
                Map.of("present", true, "track", libraryOnly)))
        .andExpect(status().isOk());
    assertThat(page(scope).items()).isEmpty();
    assertThat(summary(scope, "UTC").listenedMs()).isZero();

    UUID event = UUID.randomUUID();
    assertThat(write(scope, event, played, 0, 0)).isEqualTo(new SavedEvent(event, 0, false, 0));
    assertThat(page(scope).items())
        .containsExactly(new Item(event, played, Instant.parse(PLAYED_AT), "平台昵称"));
    assertThat(summary(scope, "UTC").playCount()).isZero();

    assertThat(write(scope, event, played, 29_999, 1).counted()).isFalse();
    assertThat(summary(scope, "UTC").topTracks()).isEmpty();
    SavedEvent counted = write(scope, event, played, 30_000, 3);
    assertThat(counted).isEqualTo(new SavedEvent(event, 30_000, true, 3));
    assertThat(write(scope, event, played, 90_000, 3)).isEqualTo(counted);
    assertThat(write(scope, event, played, 120_000, 2)).isEqualTo(counted);
    assertThat(write(scope, event, played, 29_999, 4)).isEqualTo(counted);
    assertThat(write(scope, event, played, 31_500, 5).counted()).isTrue();
    UUID shortPlay = UUID.randomUUID();
    write(scope, shortPlay, played, 0, 0);
    write(scope, shortPlay, played, 2_000, 1);

    Summary summary = summary(scope, "UTC");
    assertThat(summary.listenedMs()).isEqualTo(33_500);
    assertThat(summary.playCount()).isEqualTo(1);
    assertThat(summary.topTracks()).containsExactly(new TrackStats(played, 1, 33_500));
    assertThat(page(scope).items()).hasSize(2);
  }

  @Test
  void appliesUnknownDurationAndBothClampsAndRoundsFractionalThresholdUp() throws Exception {
    Scope scope = login();
    List<Track> tracks =
        List.of(
            track("201", null),
            track("202", 10_000L),
            track("203", 60_001L),
            track("204", 300_000L));
    long[] thresholds = {15_000, 12_000, 15_001, 30_000};
    for (int index = 0; index < thresholds.length; index++) {
      UUID event = UUID.randomUUID();
      Track track = tracks.get(index);
      long threshold = thresholds[index];
      write(scope, event, track, 0, 0);
      assertThat(write(scope, event, track, threshold - 1, 1).counted()).isFalse();
      assertThat(write(scope, event, track, threshold, 2).counted()).isTrue();
    }
    Summary summary = summary(scope, "UTC");
    assertThat(summary.playCount()).isEqualTo(4);
    assertThat(summary.listenedMs()).isEqualTo(72_001);
    assertThat(summary.topTracks()).hasSize(4);
  }

  @Test
  void forbidsMovingAnEventAcrossTimeTrackOrAccountAndRejectsOldSessionHeaders() throws Exception {
    Scope old = login();
    UUID event = UUID.randomUUID();
    Track played = track("301", 60_000L);
    write(old, event, played, 0, 0);
    performWrite(old, event, new EventWrite(track("302", null), PLAYED_AT, 1L, 1, null, null))
        .andExpect(status().isBadRequest());
    performWrite(old, event, new EventWrite(played, "2026-12-21T08:00:00.124Z", 1L, 1, null, null))
        .andExpect(status().isBadRequest());
    performWrite(old, UUID.randomUUID(), new EventWrite(played, PLAYED_AT, 1L, 1, null, null))
        .andExpect(status().isBadRequest());
    performWrite(
            old, UUID.randomUUID(), new EventWrite(played, PLAYED_AT, 1L, 0, old.binding(), "1"))
        .andExpect(status().isBadRequest());

    Scope changed = login();
    performWrite(
            old, UUID.randomUUID(), new EventWrite(played, PLAYED_AT, 0L, 0, old.binding(), "99"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    performWrite(changed, event, new EventWrite(played, PLAYED_AT, 1L, 1, null, null))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    assertThat(write(old, event, track("301", 1L), 12000, 1).counted()).isFalse();
    assertThat(page(changed).items()).isEmpty();
    assertThat(summary(changed, "UTC").playCount()).isZero();
  }

  @Test
  void retriesFromTwoBrowsersShareOneEventAndOneCount() throws Exception {
    String user = UUID.randomUUID().toString();
    Scope first = confirm(UUID.randomUUID().toString(), user, null);
    Scope second = confirm(UUID.randomUUID().toString(), user, null);
    assertThat(first.accountId()).isEqualTo(second.accountId());
    UUID event = UUID.randomUUID();
    Track track = track("401", 120_000L);
    var ready = new CyclicBarrier(2);
    var pool = Executors.newFixedThreadPool(2);
    try {
      var tasks =
          List.of(first, second).stream()
              .map(
                  scope ->
                      pool.submit(
                          () -> {
                            ready.await(10, TimeUnit.SECONDS);
                            write(scope, event, track, 0, 0);
                            write(scope, event, track, 30_000, 1);
                            return null;
                          }))
              .toList();
      for (var task : tasks) {
        task.get(15, TimeUnit.SECONDS);
      }
    } finally {
      pool.shutdownNow();
    }
    assertThat(page(second).items()).hasSize(1);
    Summary result = summary(second, "UTC");
    assertThat(result.listenedMs()).isEqualTo(30_000);
    assertThat(result.playCount()).isEqualTo(1);
  }

  @Test
  void pagesEqualTimesWithoutRepeatingOlderEventsAndBucketsByBrowserDate() throws Exception {
    Scope scope = login();
    Track first = track("501", null);
    Track second = track("502", null);
    LocalDate utcDate = LocalDate.now(ZoneOffset.UTC).minusDays(3);
    String time = utcDate.atTime(2, 0).toInstant(ZoneOffset.UTC).toString();
    String previous = utcDate.minusDays(1).atTime(2, 0).toInstant(ZoneOffset.UTC).toString();
    start(scope, "00000000-0000-0000-0000-000000000501", first, time);
    start(scope, "00000000-0000-0000-0000-000000000502", second, time);
    start(scope, "00000000-0000-0000-0000-000000000503", second, previous);

    Page newest = page(scope, "1", null);
    assertThat(newest.items())
        .containsExactly(
            new Item(
                UUID.fromString("00000000-0000-0000-0000-000000000502"),
                second,
                Instant.parse(time),
                "平台昵称"));
    assertThat(newest.nextCursor()).isNotBlank();
    Page older = page(scope, "1", newest.nextCursor());
    assertThat(older.items())
        .containsExactly(
            new Item(
                UUID.fromString("00000000-0000-0000-0000-000000000501"),
                first,
                Instant.parse(time),
                "平台昵称"));
    assertThat(page(scope, "1", older.nextCursor()).items().get(0).playedAt())
        .isEqualTo(Instant.parse(previous));

    var utcDays = summary(scope, "UTC").days();
    assertThat(utcDays).hasSize(371);
    assertThat(utcDays.get(0).date()).isEqualTo(LocalDate.now(ZoneOffset.UTC).minusDays(370));
    assertThat(utcDays.get(370).date()).isEqualTo(LocalDate.now(ZoneOffset.UTC));
    assertThat(utcDays.stream().filter(day -> day.count() > 0))
        .containsExactly(
            new HistoryModels.Day(utcDate.minusDays(1), 1), new HistoryModels.Day(utcDate, 2));
    var westDays = summary(scope, "America/Los_Angeles").days();
    assertThat(westDays.get(370).date()).isEqualTo(LocalDate.now(ZoneId.of("America/Los_Angeles")));
    assertThat(westDays.stream().filter(day -> day.count() > 0))
        .containsExactly(
            new HistoryModels.Day(utcDate.minusDays(2), 1),
            new HistoryModels.Day(utcDate.minusDays(1), 2));

    mvc.perform(scoped(get(BASE).param("cursor", "broken"), scope))
        .andExpect(status().isBadRequest());
    mvc.perform(scoped(get(BASE).param("limit", "501"), scope)).andExpect(status().isBadRequest());
    mvc.perform(scoped(get(BASE + "/summary").param("tz", "+08:00"), scope))
        .andExpect(status().isBadRequest());
  }

  @Test
  void recentAndHeatmapIncludeAllCountedEvents() throws Exception {
    Scope scope = login();
    var jdbc = new JdbcTemplate(dataSource);
    LocalDate date = LocalDate.now(ZoneOffset.UTC).minusDays(1);
    List<Object[]> trackRows = new ArrayList<>();
    List<Object[]> eventRows = new ArrayList<>();
    for (int index = 0; index < 501; index++) {
      Track track = track(Integer.toString(80_000 + index), null);
      trackRows.add(new Object[] {track.id(), track.providerTrackKey(), track.title()});
      eventRows.add(
          new Object[] {
            scope.accountId(),
            UUID.randomUUID().toString(),
            date.atStartOfDay().plusSeconds(index),
            scope.binding(),
            track.id()
          });
    }
    jdbc.batchUpdate(
        """
        INSERT INTO lunarchant.track (public_id, provider, provider_track_key, title, artists_json)
        VALUES (?, 'netease', ?, ?, '[]')
        """,
        trackRows);
    jdbc.batchUpdate(
        """
        INSERT INTO lunarchant.play_event (account_id, event_id, track_id, played_at, listened_ms, counted, seq,source_account_id,source_provider,source_user_id,source_name,credential_version,threshold_ms)
        SELECT CAST(? AS bigint), CAST(? AS uniqueidentifier), id, CAST(? AS datetime2), 15000, 1, 1,?,'netease','test','test',1,15000
        FROM lunarchant.track WHERE public_id = ?
        """,
        eventRows);

    assertThat(page(scope).items()).hasSize(50);
    Page first = page(scope, "499", null);
    assertThat(first.items()).hasSize(499);
    Page last = page(scope, "2", first.nextCursor());
    assertThat(last.items()).hasSize(2);
    assertThat(last.items().get(0).track().providerTrackKey()).isEqualTo("80001");
    assertThat(last.nextCursor()).isNull();
    Summary summary = summary(scope, "UTC");
    assertThat(summary.days().stream().filter(day -> day.count() > 0))
        .containsExactly(new HistoryModels.Day(date, 501));
    assertThat(summary.playCount()).isEqualTo(501);
    assertThat(summary.topTracks()).hasSize(501);
  }

  @Test
  void ranksCaseSensitiveQqTracksWhileKeepingAggregateListeningAcrossProviders() throws Exception {
    Scope netease = login();
    var client = new AccountTestClient(mvc, json, TOKEN);
    var session =
        client.fixture(netease.token(), "qq", UUID.randomUUID().toString(), UUID.randomUUID());
    String qqBinding =
        session.accounts().stream()
            .filter(account -> account.provider().equals("qq"))
            .findFirst()
            .orElseThrow()
            .id();
    Scope qq = new Scope(netease.token(), session.user().id(), session.revision(), qqBinding);
    Track first = track("qq", "QqMid", 120_000L);
    Track second = track("qq", "qqMid", 120_000L);
    Track other = track("990", 120_000L);
    for (Track played : List.of(first, second, other)) {
      Scope scope = played.provider().equals("qq") ? qq : netease;
      UUID event = UUID.randomUUID();
      write(scope, event, played, 0, 0);
      assertThat(write(scope, event, played, 30_000, 1).counted()).isTrue();
    }

    Summary summary =
        read(
            mvc.perform(
                scoped(get(BASE + "/summary").param("tz", "UTC").param("provider", "qq"), qq)),
            Summary.class);
    assertThat(summary.topTracks())
        .containsExactlyInAnyOrder(
            new TrackStats(first, 1, 30_000), new TrackStats(second, 1, 30_000));
    assertThat(summary.playCount()).isEqualTo(3);
    assertThat(summary.listenedMs()).isEqualTo(90_000);
    assertThat(summary(qq, "UTC").topTracks()).containsExactly(new TrackStats(other, 1, 30_000));
    assertThat(page(qq).items())
        .extracting(Item::track)
        .containsExactlyInAnyOrder(first, second, other);
  }

  @Test
  void rejectsInvalidProviderAndStartsWithoutValidTickets() throws Exception {
    Scope scope = login();
    mvc.perform(scoped(get(BASE + "/summary").param("tz", "UTC").param("provider", "other"), scope))
        .andExpect(status().isBadRequest());
    performWrite(
            scope,
            UUID.randomUUID(),
            new EventWrite(track("990", 1000L), PLAYED_AT, 0L, 0, null, null))
        .andExpect(status().isBadRequest());
  }

  private Scope login() throws Exception {
    return confirm(UUID.randomUUID().toString(), UUID.randomUUID().toString(), null);
  }

  private Scope confirm(String token, String user, Scope previous) throws Exception {
    if (previous == null) token = AccountTestClient.newToken();
    var session =
        new AccountTestClient(mvc, json, TOKEN).fixture(token, "netease", user, UUID.randomUUID());
    return new Scope(
        token, session.user().id(), session.revision(), session.accounts().get(0).id());
  }

  private Page page(Scope scope) throws Exception {
    return page(scope, null, null);
  }

  private Page page(Scope scope, String limit, String cursor) throws Exception {
    var request = get(BASE);
    if (limit != null) {
      request.param("limit", limit);
    }
    if (cursor != null) {
      request.param("cursor", cursor);
    }
    return read(mvc.perform(scoped(request, scope)), Page.class);
  }

  private Summary summary(Scope scope, String tz) throws Exception {
    return read(mvc.perform(scoped(get(BASE + "/summary").param("tz", tz), scope)), Summary.class);
  }

  private void start(Scope scope, String event, Track track, String time) throws Exception {
    performWrite(
            scope, UUID.fromString(event), new EventWrite(track, time, 0L, 0, scope.binding(), "1"))
        .andExpect(status().isOk());
    performWrite(scope, UUID.fromString(event), new EventWrite(track, time, 15000L, 1, null, null))
        .andExpect(status().isOk());
  }

  private SavedEvent write(Scope scope, UUID event, Track track, long ms, int seq)
      throws Exception {
    return read(
        performWrite(
            scope,
            event,
            new EventWrite(
                track,
                PLAYED_AT,
                ms,
                seq,
                seq == 0 ? scope.binding() : null,
                seq == 0 ? "1" : null)),
        SavedEvent.class);
  }

  private ResultActions performWrite(Scope scope, UUID event, EventWrite input) throws Exception {
    return mvc.perform(body(put(BASE + "/events/" + event), scope, input));
  }

  private <T> T read(ResultActions result, Class<T> type) throws Exception {
    byte[] body =
        result.andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
    return json.readValue(body, type);
  }

  private MockHttpServletRequestBuilder body(
      MockHttpServletRequestBuilder request, Scope scope, Object input) {
    return scoped(request, scope)
        .contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsString(input));
  }

  private static MockHttpServletRequestBuilder scoped(
      MockHttpServletRequestBuilder request, Scope scope) {
    return request
        .header(HttpHeaders.AUTHORIZATION, TOKEN)
        .header("X-Session-Token", scope.token())
        .header("X-Account-Id", scope.accountId())
        .header("X-Session-Revision", scope.revision());
  }

  private static Track track(String key, Long durationMs) {
    return track("netease", key, durationMs);
  }

  private static Track track(String provider, String key, Long durationMs) {
    String id =
        provider
            + ":"
            + Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString(key.getBytes(StandardCharsets.UTF_8));
    return new Track(
        id, provider, key, "曲目 " + key, List.of("测试歌手"), null, null, durationMs, Map.of());
  }

  private record Scope(String token, String accountId, long revision, String binding) {}
}
