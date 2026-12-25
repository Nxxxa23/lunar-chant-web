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
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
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
              + "|lunarchant_v6_upgrade|lunarchant_v6_empty)"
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
    assertThat(jdbc.queryForObject("SELECT DB_NAME()", String.class))
        .isIn(DATABASE, "lunarchant_v6_upgrade", "lunarchant_v6_empty");
    assertThat(
            jdbc.queryForList(
                """
        SELECT version FROM lunarchant.flyway_schema_history
        WHERE version IS NOT NULL AND success = 1
        ORDER BY installed_rank
        """,
                String.class))
        .containsExactly("1", "2", "3", "4", "5", "6");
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

    Scope other = confirm(user + "-other", first, UUID.randomUUID());
    assertThat(call(first, "GET", "/me/settings", null, 409).path("code").asString())
        .isEqualTo("ACCOUNT_CHANGED");
    assertThat(call(other, "GET", "/me/settings", null, 200).path("version").asInt()).isZero();
    assertThat(call(other, "GET", "/me/assets/" + assetId, null, 404).path("code").asString())
        .isEqualTo("RESOURCE_NOT_FOUND");
  }

  @Test
  @Transactional
  void remoteSnapshotReplacesLocalAppendAndHistoryCursorUsesSqlServerUuidOrdering()
      throws Exception {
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
    var snapshot = Map.of("mode", "replaceAll", "items", List.of(playlist));
    var initial = call(account, "PUT", "/playlists/snapshot", snapshot, 200).path("items").get(0);
    String id = initial.path("id").asString();
    String addPath = "/playlist-snapshots/" + id + "/tracks/" + local.id();
    assertThat(
            call(account, "PUT", addPath, Map.of("present", true, "track", local), 200)
                .path("playlist")
                .path("members")
                .get(1)
                .path("origin")
                .asString())
        .isEqualTo("LOCAL");
    assertThat(
            call(account, "PUT", addPath, Map.of("present", true, "track", local), 200)
                .path("playlist")
                .path("members")
                .size())
        .isEqualTo(2);
    var replacement =
        call(account, "PUT", "/playlists/snapshot", snapshot, 200).path("items").get(0);
    assertThat(replacement.path("id").asString()).isEqualTo(id);
    assertThat(replacement.path("members").size()).isEqualTo(1);
    assertThat(replacement.path("members").get(0).path("providerEntryId").asString())
        .isEqualTo("fixture-file");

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
  @EnabledIfEnvironmentVariable(
      named = "SQL_INTEGRATION_JDBC_URL",
      matches = ".*databaseName=lunarchant_v6_upgrade;.*")
  void v5DataRemainsReadableUnderTheOriginalAccountId(@Autowired JdbcTemplate jdbc)
      throws Exception {
    assertThat(
            jdbc.queryForObject("SELECT COUNT(*) FROM lunarchant.session_account", Integer.class))
        .isZero();
    var client = new AccountTestClient(mvc, json, "Bearer " + TOKEN);
    assertThat(client.session("legacy-v5-fixture-token").user()).isNull();
    String id =
        jdbc.queryForObject(
            "SELECT CAST(id AS varchar(20)) FROM lunarchant.music_account WHERE provider_user_id = 'v5-upgrade-fixture'",
            String.class);
    String token = AccountTestClient.newToken();
    var initial = client.register(token, "migration_fixture");
    var bound =
        client.read(
            client.confirm(
                token, initial, UUID.randomUUID(), "netease", "v5-upgrade-fixture", null),
            200);
    assertThat(bound.activeAccount().id()).isEqualTo(id);
    Scope scope = new Scope(token, id, bound.revision());
    assertThat(
            call(scope, "GET", "/me/playback-state", null, 200)
                .path("data")
                .path("currentTimeMs")
                .asInt())
        .isEqualTo(24000);
    assertThat(
            call(scope, "GET", "/playlists", null, 200)
                .path("items")
                .get(0)
                .path("title")
                .asString())
        .isEqualTo("V5 playlist");
    assertThat(call(scope, "GET", "/history", null, 200).path("items").size()).isEqualTo(1);
    mvc.perform(
            request(HttpMethod.GET, "/internal/v1/me/assets/9748b7e6-f3da-4616-8a17-de35d0b7c56a")
                .headers(headers(scope)))
        .andExpect(status().isOk());
  }

  private Scope confirm(String user, Scope previous, UUID attempt) throws Exception {
    String token = previous == null ? AccountTestClient.newToken() : previous.token();
    var view =
        new AccountTestClient(mvc, json, "Bearer " + TOKEN).fixture(token, "kugou", user, attempt);
    return new Scope(token, view.activeAccount().id(), view.revision());
  }

  private JsonNode event(Scope scope, Track track, UUID id, String time, int seq, int duration)
      throws Exception {
    return call(
        scope,
        "PUT",
        "/history/events/" + id,
        Map.of("track", track, "playedAt", time, "seq", seq, "listenedMs", duration),
        200);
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
