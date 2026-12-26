package app.lunarchant.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import app.lunarchant.server.track.Track;
import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(
    properties = {
      "app.internal-token=a11-native-fixture-token",
      "app.credential-key=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
      "app.credential-key-version=1",
    })
@AutoConfigureMockMvc
class SqlServerAccountIT {

  private static final String DATABASE = "lunarchant_a11_test";
  private static final String TOKEN = "a11-native-fixture-token";
  private static final String REQUEST_ID = "a11-native";
  private static final Pattern TEST_URL =
      Pattern.compile(
          "(?i)^jdbc:sqlserver://[^;{}\\s]+;databaseName="
              + "("
              + DATABASE
              + ")"
              + "(?:;(?:encrypt|trustServerCertificate|integratedSecurity|authenticationScheme|hostNameInCertificate|loginTimeout)=[^;{}]+)*;?$");
  private static final byte[] PNG =
      Base64.getDecoder()
          .decode(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAsUAAAAASUVORK5CYII=");

  @Autowired private MockMvc mvc;
  @Autowired private JsonMapper json;

  @DynamicPropertySource
  static void sqlServer(DynamicPropertyRegistry registry) {
    String url = System.getenv("SQL_INTEGRATION_JDBC_URL");
    if (url == null || !TEST_URL.matcher(url).matches()) {
      throw new IllegalStateException(
          "Set SQL_INTEGRATION_JDBC_URL to a SQL Server URL naming database " + DATABASE + ".");
    }
    registry.add("spring.datasource.url", () -> url);
    registry.add(
        "spring.datasource.username",
        () -> System.getenv().getOrDefault("SQL_INTEGRATION_USER", ""));
    registry.add(
        "spring.datasource.password",
        () -> System.getenv().getOrDefault("SQL_INTEGRATION_PASSWORD", ""));
    registry.add("spring.datasource.hikari.maximum-pool-size", () -> 4);
    registry.add("spring.sql.init.mode", () -> "never");
  }

  @BeforeAll
  static void checkDatabase(@Autowired JdbcTemplate jdbc) {
    assertThat(jdbc.queryForObject("SELECT DB_NAME()", String.class)).isEqualTo(DATABASE);
    assertThat(
            jdbc.queryForList(
                """
        SELECT version FROM lunarchant.flyway_schema_history
        WHERE version IS NOT NULL AND success = 1
        ORDER BY installed_rank
        """,
                String.class))
        .containsExactly("1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12");
  }

  @Test
  void nativeMigrationPreservesCaseSensitiveTrackKeysInCaseInsensitiveDatabase() throws Exception {
    String verifier =
        new ClassPathResource("sql/a01-baseline.sql").getContentAsString(StandardCharsets.UTF_8);
    // The sqlcmd fixture changes session options such as NOCOUNT. Give it a dedicated connection.
    try (var connection =
            DriverManager.getConnection(
                System.getenv("SQL_INTEGRATION_JDBC_URL"),
                System.getenv().getOrDefault("SQL_INTEGRATION_USER", ""),
                System.getenv().getOrDefault("SQL_INTEGRATION_PASSWORD", ""));
        var statement = connection.createStatement()) {
      statement.execute(verifier);
    }
  }

  @Test
  @Transactional
  void twoSessionsRestoreProfileAndPreferencesWhileOtherAccountsCannotReadAssets()
      throws Exception {
    String user = "fixture-" + UUID.randomUUID();
    Scope first = confirm(user, null, UUID.randomUUID());
    Scope second = confirm(user, null, UUID.randomUUID());
    assertThat(second.id()).isEqualTo(first.id());

    JsonNode asset =
        decode(
            mvc.perform(
                    multipart("/internal/v1/me/assets/avatar")
                        .file(new MockMultipartFile("file", "fixture.png", "image/png", PNG))
                        .headers(headers(first)))
                .andExpect(status().isCreated())
                .andReturn()
                .getResponse());
    String assetId = asset.path("assetId").asString();
    assertThat(
            call(
                    first,
                    "PATCH",
                    "/me/profile",
                    Map.of("nickname", "跨端验收", "avatarAssetId", assetId),
                    200)
                .path("avatarUrl")
                .asString())
        .isEqualTo("/api/v1/me/assets/" + assetId);
    assertThat(call(second, "GET", "/me/profile", null, 200).path("nickname").asString())
        .isEqualTo("跨端验收");
    mvc.perform(
            request(HttpMethod.GET, "/internal/v1/me/assets/" + assetId).headers(headers(second)))
        .andExpect(status().isOk())
        .andExpect(content().bytes(PNG));

    assertThat(call(first, "GET", "/me/settings", null, 200))
        .isEqualTo(json.readTree("{\"version\":0,\"data\":null}"));
    var settings = Map.of("appearance", Map.of("themeMode", "day"));
    save(first, "/me/settings", 0, settings, 200);
    assertThat(call(second, "GET", "/me/settings", null, 200).path("data"))
        .isEqualTo(json.valueToTree(settings));
    assertThat(save(second, "/me/settings", 0, settings, 409).path("code").asString())
        .isEqualTo("STATE_VERSION_CONFLICT");

    Scope other = confirm(user + "-other", null, UUID.randomUUID());
    first = new Scope(other.token(), first.id(), first.revision());
    assertThat(call(first, "GET", "/me/settings", null, 409).path("code").asString())
        .isEqualTo("ACCOUNT_CHANGED");
    assertThat(call(other, "GET", "/me/settings", null, 200).path("version").asInt()).isZero();
    assertThat(call(other, "GET", "/me/assets/" + assetId, null, 404).path("code").asString())
        .isEqualTo("RESOURCE_NOT_FOUND");
  }

  @Test
  @Transactional
  void importCreatesIndependentCopiesAndHistoryCursorUsesSqlServerUuidOrdering() throws Exception {
    String tag = UUID.randomUUID().toString();
    Scope account = confirm("fixture-" + tag, null, UUID.randomUUID());
    Track remote = track(tag + "-remote");
    Track local = track(tag + "-local");
    var playlist =
        Map.of(
            "provider",
            "kugou",
            "providerPlaylistId",
            "list-" + tag,
            "title",
            "验收歌单",
            "description",
            "",
            "members",
            List.of(
                Map.of("track", remote, "providerEntryId", "fixture-file", "origin", "REMOTE")));
    var binding =
        new AccountTestClient(mvc, json, "Bearer " + TOKEN)
            .session(account.token())
            .accounts()
            .get(0);
    var snapshot =
        Map.of(
            "playlist",
            playlist,
            "requestId",
            UUID.randomUUID(),
            "includeFavorites",
            true,
            "accountId",
            binding.id(),
            "credentialVersion",
            binding.credentialVersion());
    var initial = call(account, "POST", "/playlists/import", snapshot, 200).path("playlist");
    String id = initial.path("id").asString();
    String addPath = "/playlists/" + id + "/members";
    assertThat(call(account, "POST", addPath, Map.of("track", local), 200).path("members").size())
        .isEqualTo(2);
    var receipt = new java.util.HashMap<String, Object>(snapshot);
    receipt.remove("playlist");
    receipt.put("provider", playlist.get("provider"));
    receipt.put("providerPlaylistId", playlist.get("providerPlaylistId"));
    var saved = call(account, "POST", "/playlists/import/receipt", receipt, 200).path("playlist");
    assertThat(saved.path("id").asString()).isEqualTo(id);
    assertThat(saved.path("members").size()).isEqualTo(2);
    assertThat(
            call(account, "POST", "/playlists/import", snapshot, 200)
                .path("playlist")
                .path("members")
                .size())
        .isEqualTo(2);
    var secondImport = new java.util.HashMap<String, Object>(snapshot);
    secondImport.put("requestId", UUID.randomUUID());
    var replacement =
        call(account, "POST", "/playlists/import", secondImport, 200).path("playlist");
    assertThat(replacement.path("id").asString()).isNotEqualTo(id);
    assertThat(replacement.path("members").size()).isEqualTo(1);
    assertThat(replacement.path("title").asString()).isEqualTo("验收歌单（2）");

    String tail = tag.substring(tag.length() - 11);
    UUID olderInSql = UUID.fromString("f0000000-0000-4000-8000-0" + tail);
    UUID newerInSql = UUID.fromString("10000000-0000-4000-8000-f" + tail);
    String playedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS).toString();
    event(account, remote, olderInSql, playedAt, 0, 0);
    event(account, local, newerInSql, playedAt, 0, 0);
    String newestPage = "/internal/v1/history?limit=1";
    var first =
        decode(
            mvc.perform(request(HttpMethod.GET, newestPage).headers(headers(account)))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse());
    assertThat(first.path("items").get(0).path("track").path("id").asString())
        .isEqualTo(local.id());
    var second =
        decode(
            mvc.perform(
                    request(HttpMethod.GET, newestPage)
                        .headers(headers(account))
                        .param("cursor", first.path("nextCursor").asString()))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse());
    assertThat(second.path("items").get(0).path("track").path("id").asString())
        .isEqualTo(remote.id());
    assertThat(second.path("nextCursor").isNull()).isTrue();

    var counted = event(account, local, newerInSql, playedAt, 1, 30_000);
    assertThat(counted.path("counted").asBoolean()).isTrue();
    assertThat(event(account, local, newerInSql, playedAt, 1, 30_000)).isEqualTo(counted);
    var summary =
        decode(
            mvc.perform(
                    request(HttpMethod.GET, "/internal/v1/history/summary")
                        .param("tz", "UTC")
                        .headers(headers(account)))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse());
    assertThat(summary.path("playCount").asInt()).isEqualTo(1);
    assertThat(summary.path("listenedMs").asInt()).isEqualTo(30_000);
  }

  @Test
  @Transactional
  void tenThousandEntriesKeepPositionsAcrossBatches() throws Exception {
    var tag = UUID.randomUUID().toString();
    var owner = confirm("bulk-" + tag, null, UUID.randomUUID());
    var binding =
        new AccountTestClient(mvc, json, "Bearer " + TOKEN)
            .session(owner.token())
            .accounts()
            .get(0);
    var members =
        java.util.stream.IntStream.range(0, 10000)
            .mapToObj(i -> Map.of("origin", "REMOTE", "track", track(tag + "-" + i)))
            .toList();
    var playlist =
        Map.of(
            "title",
            "大歌单",
            "description",
            "",
            "provider",
            "kugou",
            "providerPlaylistId",
            "bulk",
            "members",
            members);
    var payload =
        Map.of(
            "playlist",
            playlist,
            "requestId",
            UUID.randomUUID(),
            "includeFavorites",
            true,
            "accountId",
            binding.id(),
            "credentialVersion",
            binding.credentialVersion());
    var copy = call(owner, "POST", "/playlists/import", payload, 200);
    var saved = copy.path("playlist").path("members");
    assertThat(saved.size()).isEqualTo(10000);
    assertThat(copy.path("favoriteTrackIds").size()).isEqualTo(10000);
    for (int i = 0; i < 10000; i++) {
      assertThat(saved.get(i).path("track").path("providerTrackKey").asString())
          .isEqualTo(tag + "-" + i);
    }

    Track opening = track(tag + "-opening");
    var destination =
        call(owner, "POST", "/playlists", Map.of("title", "曲目合集", "tracks", List.of(opening)), 201);
    String path = "/playlists/" + destination.path("id").asString() + "/members";
    var batch = members.stream().map(member -> member.get("track")).toList();
    var appended = call(owner, "POST", path, Map.of("tracks", batch), 200).path("members");
    assertThat(appended.size()).isEqualTo(10001);
    assertThat(appended.get(0)).isEqualTo(destination.path("members").get(0));
    for (int i = 0; i < 10000; i++) {
      assertThat(appended.get(i + 1).path("track")).isEqualTo(saved.get(i).path("track"));
    }
  }

  @Test
  @Transactional
  void nativeSearchHistoryUsesUnicodeAndLatestOrder() throws Exception {
    var scope = confirm("search-" + UUID.randomUUID(), null, UUID.randomUUID());
    String path = "/me/search-history";
    call(scope, "POST", path, Map.of("q", "Blue"), 200);
    call(scope, "POST", path, Map.of("q", " 周杰伦 "), 200);
    var result = call(scope, "POST", path, Map.of("q", "blue"), 200);
    assertThat(result.path("items")).isEqualTo(json.valueToTree(List.of("blue", "周杰伦")));
  }

  @Test
  @Transactional
  void mixedHistoryKeepsSourceAcrossRebindingAndCountsBeyondTheFirstPage(
      @Autowired JdbcTemplate jdbc) throws Exception {
    var tag = UUID.randomUUID().toString();
    var scope = confirm("history-" + tag, null, UUID.randomUUID());
    var client = new AccountTestClient(mvc, json, "Bearer " + TOKEN);
    var initial = client.session(scope.token());
    var original = initial.accounts().get(0);
    jdbc.update(
        "UPDATE lunarchant.music_account SET nickname=? WHERE id=?", "原酷狗身份", original.id());
    var both =
        client.read(
            client.confirm(
                scope.token(), initial, UUID.randomUUID(), "netease", "other-" + tag, null),
            200);
    var day = LocalDate.now(ZoneOffset.UTC).minusDays(2);
    var first = day.atTime(15, 59, 59).toInstant(ZoneOffset.UTC).toString();
    var second = day.atTime(16, 0).toInstant(ZoneOffset.UTC).toString();
    var song =
        new Track(
            "netease:MTIz", "netease", "123", "同一首", List.of("歌手"), null, null, 180000L, Map.of());
    var other = track(tag);
    var events = List.of(song, song, other, track(tag + "-short"));
    int[] listened = {40000, 40000, 35000, 5000};
    for (int i = 0; i < events.size(); i++) {
      var key = UUID.randomUUID();
      String time = i < 2 ? first : second;
      event(scope, events.get(i), key, time, 0, 0);
      var saved = event(scope, events.get(i), key, time, 1, listened[i]);
      assertThat(event(scope, events.get(i), key, time, 1, listened[i])).isEqualTo(saved);
    }
    var n = call(scope, "GET", "/history/summary?tz=UTC&provider=netease", null, 200);
    var k = call(scope, "GET", "/history/summary?tz=UTC&provider=kugou", null, 200);
    assertThat(n.path("listenedMs").asLong()).isEqualTo(120000);
    assertThat(n.path("playCount").asLong()).isEqualTo(3);
    assertThat(n.path("topTracks").get(0).path("playCount").asLong()).isEqualTo(2);
    assertThat(k.path("topTracks").get(0).path("playCount").asLong()).isEqualTo(1);
    assertThat(k.path("days")).isEqualTo(n.path("days"));
    assertThat(n.path("days").get(368).path("count").asInt()).isEqualTo(3);
    var shanghai = call(scope, "GET", "/history/summary?tz=Asia/Shanghai", null, 200);
    var counts = new java.util.HashMap<String, Integer>();
    shanghai
        .path("days")
        .forEach(d -> counts.put(d.path("date").asString(), d.path("count").asInt()));
    assertThat(counts.get(day.toString())).isEqualTo(2);
    assertThat(counts.get(day.plusDays(1).toString())).isEqualTo(1);
    var removed =
        client.read(
            mvc.perform(
                client.headers(
                    org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                        "/internal/v1/session/accounts/" + original.id()),
                    scope.token(),
                    both)),
            200);
    client.read(
        client.confirm(scope.token(), removed, UUID.randomUUID(), "kugou", "new-" + tag, null),
        200);
    String fresh = AccountTestClient.newToken();
    var newUser = client.register(fresh, "owner" + tag.substring(0, 8));
    client.read(
        client.confirm(fresh, newUser, UUID.randomUUID(), "kugou", "history-" + tag, null), 200);
    var newOwner = new Scope(fresh, newUser.user().id(), newUser.revision());
    var snapshot = call(scope, "GET", "/history", null, 200).path("items");
    assertThat(snapshot.size()).isEqualTo(4);
    assertThat(snapshot.get(0).path("sourceName").asString()).isEqualTo("原酷狗身份");
    assertThat(call(newOwner, "GET", "/history", null, 200).path("items").size()).isZero();
    jdbc.update(
        """
    INSERT INTO lunarchant.play_event
      (account_id,event_id,track_id,played_at,listened_ms,seq,source_account_id, source_provider,source_user_id,source_name,credential_version,threshold_ms,counted)
    SELECT TOP 501 e.account_id,NEWID(),e.track_id,e.played_at,e.listened_ms,e.seq,e.source_account_id,
      e.source_provider,e.source_user_id,e.source_name,e.credential_version,e.threshold_ms,e.counted
    FROM lunarchant.play_event e CROSS JOIN sys.all_objects a WHERE e.account_id=? AND source_provider='netease'
    """,
        scope.id());
    var page = call(scope, "GET", "/history?limit=500", null, 200);
    var tail =
        call(
            scope,
            "GET",
            "/history?limit=500&cursor=" + page.path("nextCursor").asString(),
            null,
            200);
    var seen = new java.util.HashSet<String>();
    for (var result : List.of(page, tail))
      result.path("items").forEach(item -> seen.add(item.path("eventId").asString()));
    assertThat(seen).hasSize(505);
    assertThat(tail.path("nextCursor").isNull()).isTrue();
    var all = call(scope, "GET", "/history/summary?tz=UTC", null, 200);
    assertThat(all.path("days").get(368).path("count").asInt()).isEqualTo(504);
    assertThat(all.path("playCount").asLong()).isEqualTo(504);
  }

  private Scope confirm(String user, Scope previous, UUID attempt) throws Exception {
    String token = previous == null ? AccountTestClient.newToken() : previous.token();
    var view =
        new AccountTestClient(mvc, json, "Bearer " + TOKEN).fixture(token, "kugou", user, attempt);
    return new Scope(token, view.user().id(), view.revision());
  }

  private JsonNode event(Scope scope, Track track, UUID id, String time, int seq, int duration)
      throws Exception {
    var payload =
        new java.util.HashMap<String, Object>(
            Map.of("track", track, "playedAt", time, "seq", seq, "listenedMs", duration));
    if (seq == 0) {
      var binding =
          new AccountTestClient(mvc, json, "Bearer " + TOKEN)
              .session(scope.token()).accounts().stream()
                  .filter(a -> a.provider().equals(track.provider()))
                  .findFirst()
                  .orElseThrow();
      payload.put("accountId", binding.id());
      payload.put("credentialVersion", binding.credentialVersion());
    }
    return call(scope, "PUT", "/history/events/" + id, payload, 200);
  }

  private JsonNode save(Scope scope, String resource, long version, Object data, int status)
      throws Exception {
    return call(scope, "PUT", resource, Map.of("version", version, "data", data), status);
  }

  private JsonNode call(Scope scope, String method, String path, Object data, int expected)
      throws Exception {
    var request =
        request(HttpMethod.valueOf(method), "/internal/v1" + path).headers(headers(scope));
    if (data != null)
      request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(data));
    return decode(
        mvc.perform(request)
            .andExpect(status().is(expected))
            .andExpect(header().string("X-Request-Id", REQUEST_ID))
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "private, no-store"))
            .andReturn()
            .getResponse());
  }

  private JsonNode decode(MockHttpServletResponse response) {
    return json.readTree(response.getContentAsByteArray());
  }

  private static HttpHeaders headers(Scope scope) {
    var headers = new HttpHeaders();
    headers.setBearerAuth(TOKEN);
    headers.set("X-Request-Id", REQUEST_ID);
    headers.set("X-Session-Token", scope.token());
    if (scope.id() != null) {
      headers.set("X-Account-Id", scope.id());
      headers.set("X-Session-Revision", Long.toString(scope.revision()));
    }
    return headers;
  }

  private static Track track(String key) {
    String id =
        "kugou:"
            + Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString(key.getBytes(StandardCharsets.UTF_8));
    return new Track(id, "kugou", key, "验收曲目", List.of("验收艺人"), null, null, 120_000L, Map.of());
  }

  private record Scope(String token, String id, long revision) {}
}
