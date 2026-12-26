package app.lunarchant.server.profile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import app.lunarchant.server.AccountTestClient;
import app.lunarchant.server.SqlServerTestSchema;
import java.util.Arrays;
import java.util.Base64;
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
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a10;MODE=MSSQLServer",
      "app.internal-token=a10-internal-test-token",
      "app.credential-key=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
      "app.asset-max-bytes=1024",
    })
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountDataTests {

  private static final String BASE = "/internal/v1/me";
  private static final String TOKEN = "Bearer a10-internal-test-token";
  private static final byte[] PNG =
      Base64.getDecoder()
          .decode(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAsUAAAAASUVORK5CYII=");

  @Autowired private DataSource dataSource;
  @Autowired private MockMvc mvc;
  @Autowired private JsonMapper json;

  @BeforeAll
  void migrate() throws Exception {
    SqlServerTestSchema.migrate(
        dataSource,
        "V1__account_session_and_track.sql",
        "V2__session_confirmation_and_account_order.sql",
        "V5__account_preferences_and_assets.sql",
        "V6__site_users_and_platform_bindings.sql",
        "V7__site_ownership.sql",
        "V8__avatar_crop.sql",
        "V9__browser_owned_state.sql",
        "V11__search_history.sql");
  }

  @Test
  void snapshotsAreSharedByAccountAndVersionedIndependently() throws Exception {
    String user = UUID.randomUUID().toString();
    Scope first = login("kugou", user);
    Scope second = login("kugou", user);
    assertThat(second.accountId()).isEqualTo(first.accountId());
    read(first, "/settings")
        .andExpect(
            content()
                .json(
                    """
        {"version":0,"data":null}
        """));
    write(first, "/settings", 0, Map.of("appearance", Map.of("themeMode", "day")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.version").value(1));
    read(second, "/settings").andExpect(jsonPath("$.data.appearance.themeMode").value("day"));
    write(second, "/settings", 0, Map.of())
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("STATE_VERSION_CONFLICT"));
    write(second, "/settings", 1, Map.of("appearance", Map.of("themeMode", "night")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.version").value(2));
    for (String retired : new String[] {"/ui-state", "/playback-state"}) {
      read(first, retired).andExpect(status().isNotFound());
      write(first, retired, 0, Map.of()).andExpect(status().isNotFound());
    }
    write(new Scope(first.session(), first.accountId(), 0), "/settings", 2, Map.of())
        .andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    read(login("netease", user), "/settings").andExpect(jsonPath("$.version").value(0));
  }

  @Test
  void concurrentNewSnapshotsAcceptOneWriterFromTwoSessions() throws Exception {
    String user = UUID.randomUUID().toString();
    Scope first = login("kugou", user);
    Scope second = login("kugou", user);
    var barrier = new CyclicBarrier(2);
    var executor = Executors.newFixedThreadPool(2);
    try {
      var a =
          executor.submit(
              () -> {
                barrier.await(5, TimeUnit.SECONDS);
                return write(first, "/settings", 0, Map.of("player", Map.of("fontsize", 28)))
                    .andReturn()
                    .getResponse();
              });
      var b =
          executor.submit(
              () -> {
                barrier.await(5, TimeUnit.SECONDS);
                return write(second, "/settings", 0, Map.of("player", Map.of("fontsize", 36)))
                    .andReturn()
                    .getResponse();
              });
      var firstResult = a.get(10, TimeUnit.SECONDS);
      var secondResult = b.get(10, TimeUnit.SECONDS);
      assertThat(new int[] {firstResult.getStatus(), secondResult.getStatus()})
          .containsExactlyInAnyOrder(200, 409);
      var conflict = firstResult.getStatus() == 409 ? firstResult : secondResult;
      assertThat(json.readTree(conflict.getContentAsByteArray()).path("code").asString())
          .isEqualTo("STATE_VERSION_CONFLICT");
      read(first, "/settings").andExpect(jsonPath("$.version").value(1));
    } finally {
      executor.shutdownNow();
    }
  }

  @Test
  void storesVerifiedImagesAndRestrictsOwnershipAndAvatarKind() throws Exception {
    String user = UUID.randomUUID().toString();
    Scope owner = login("kugou", user);
    Scope anotherDevice = login("kugou", user);
    Scope differentAccount = login("netease", user);

    read(owner, "/profile").andExpect(jsonPath("$.nickname").isNotEmpty());
    upload(differentAccount, "avatar", PNG).andExpect(status().isCreated());
    upload(owner, "background", new byte[] {1, 2, 3}).andExpect(status().isBadRequest());
    upload(owner, "background", new byte[1025]).andExpect(status().is(413));

    String avatar = assetId(upload(owner, "avatar", PNG));
    String background = assetId(upload(owner, "background", PNG));
    read(anotherDevice, "/assets/" + avatar)
        .andExpect(header().string(HttpHeaders.CONTENT_TYPE, "image/png"))
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "private, no-store"))
        .andExpect(content().bytes(PNG));
    read(differentAccount, "/assets/" + avatar).andExpect(status().isNotFound());
    updateProfile(owner, Map.of("avatarAssetId", background)).andExpect(status().isNotFound());
    updateProfile(owner, Map.of("nickname", "自定义昵称", "avatarAssetId", avatar))
        .andExpect(jsonPath("$.avatarUrl").value("/api/v1/me/assets/" + avatar));
    read(anotherDevice, "/profile")
        .andExpect(jsonPath("$.nickname").value("自定义昵称"))
        .andExpect(jsonPath("$.avatarAssetId").value(avatar));

    var reference = Map.of("appearance", Map.of("background", Map.of("assetId", background)));
    write(differentAccount, "/settings", 0, reference).andExpect(status().isNotFound());
    write(owner, "/settings", 0, reference).andExpect(status().isOk());
  }

  @Test
  void acceptsEachDesktopImageFormatAndRejectsTruncatedAvif() throws Exception {
    Scope scope = login("kugou", UUID.randomUUID().toString());
    Map<String, String> samples =
        Map.of(
            "gif", "R0lGODlhAgACAIAAAExpcYNFoCH5BAUAAAAALAAAAAACAAIAAAICjFMAOw==",
            "jpeg",
                "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCXAVBt/9k=",
            "webp",
                "UklGRjYAAABXRUJQVlA4ICoAAACQAQCdASoCAAIAAUAmJaACdLoAA5gA/u7T3/43jwK8l2V/+HKn07JwAAA=",
            "avif",
                "AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAACIAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAqbWRhdBIACgc4ADaQENBpMhUZQmMEwAA0AACQQMkcYVFHSzZxFS4=");
    for (var sample : samples.entrySet()) {
      byte[] bytes = Base64.getDecoder().decode(sample.getValue());
      String id = assetId(upload(scope, "background", bytes));
      read(scope, "/assets/" + id)
          .andExpect(header().string(HttpHeaders.CONTENT_TYPE, "image/" + sample.getKey()));
    }
    byte[] avif = Base64.getDecoder().decode(samples.get("avif"));
    upload(scope, "background", Arrays.copyOf(avif, avif.length - 5))
        .andExpect(status().isBadRequest());
  }

  @Test
  void unboundProfileRetainsOriginalUntilReplacementCommits() throws Exception {
    var client = new AccountTestClient(mvc, json, TOKEN);
    String t1 = AccountTestClient.newToken(), t2 = AccountTestClient.newToken();
    var first = client.register(t1, "UnboundProfile");
    var second = client.login(t2, "UnboundProfile");
    Scope owner = new Scope(t1, first.user().id(), first.revision());
    Scope other = new Scope(t2, second.user().id(), second.revision());
    read(owner, "/profile").andExpect(jsonPath("$.nickname").value("UnboundProfile"));
    mvc.perform(
            scoped(patch(BASE + "/profile"), owner)
                .header("X-Binding-Revision", "1")
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("nickname", "旧授权"))))
        .andExpect(status().isConflict());
    String original = assetId(upload(owner, "avatar", PNG));
    String avatar = assetId(upload(owner, "avatar", PNG));
    var crop = Map.of("x", -8, "y", 4, "zoom", 1.5, "rotation", 90);
    updateProfile(
            owner,
            Map.of("avatarAssetId", avatar, "avatarOriginalAssetId", original, "avatarCrop", crop))
        .andExpect(status().isOk());
    updateProfile(
            owner,
            Map.of(
                "avatarAssetId",
                avatar,
                "avatarOriginalAssetId",
                original,
                "avatarCrop",
                Map.of("zoom", -4)))
        .andExpect(status().isBadRequest());
    updateProfile(other, Map.of("nickname", "夏天"))
        .andExpect(jsonPath("$.avatarCrop.rotation").value(90));
    read(other, "/profile").andExpect(jsonPath("$.avatarOriginalAssetId").value(original));
    read(other, "/assets/" + original).andExpect(content().bytes(PNG));
    String replacement = assetId(upload(owner, "avatar", PNG));
    updateProfile(owner, Map.of("avatarAssetId", replacement)).andExpect(status().isOk());
    read(other, "/assets/" + avatar).andExpect(status().isNotFound());
    read(other, "/assets/" + original).andExpect(status().isNotFound());
    read(other, "/assets/" + replacement).andExpect(status().isOk());
  }

  @Test
  void searchHistoryIsSharedTrimmedDeduplicatedAndLimited() throws Exception {
    var client = new AccountTestClient(mvc, json, TOKEN);
    var t1 = AccountTestClient.newToken();
    var t2 = AccountTestClient.newToken();
    var a = client.register(t1, "SearchHistory");
    var b = client.login(t2, "SearchHistory");
    var desktop = new Scope(t1, a.user().id(), a.revision());
    var phone = new Scope(t2, b.user().id(), b.revision());
    String path = "/search-history";
    for (int i = 0; i < 31; i++) search(desktop, " 歌曲" + i + " ").andExpect(status().isOk());
    read(phone, path)
        .andExpect(jsonPath("$.items.length()").value(30))
        .andExpect(jsonPath("$.items[29]").value("歌曲1"));
    search(phone, "歌曲9")
        .andExpect(jsonPath("$.items[0]").value("歌曲9"))
        .andExpect(jsonPath("$.items[1]").value("歌曲30"));
    read(login("netease", "search_isolated"), path).andExpect(jsonPath("$.items").isEmpty());
    search(phone, " ").andExpect(status().isBadRequest());
    search(phone, "a".repeat(101)).andExpect(status().isBadRequest());
    mvc.perform(scoped(delete(BASE + path).param("q", " 歌曲9 "), desktop))
        .andExpect(jsonPath("$.items.length()").value(29));
    mvc.perform(scoped(delete(BASE + path), desktop)).andExpect(jsonPath("$.items").isEmpty());
    read(phone, path).andExpect(jsonPath("$.items").isEmpty());
  }

  @Test
  void concurrentSearchAcrossDevicesDoesNotDuplicateTerms() throws Exception {
    String id = UUID.randomUUID().toString();
    Scope a = login("netease", id), b = login("netease", id);
    var barrier = new CyclicBarrier(2);
    var pool = Executors.newFixedThreadPool(2);
    try {
      var tasks =
          java.util.List.of(a, b).stream()
              .map(
                  scope ->
                      pool.submit(
                          () -> {
                            barrier.await(10, TimeUnit.SECONDS);
                            search(scope, scope == a ? "Blue" : "blue ").andExpect(status().isOk());
                            return true;
                          }))
              .toList();
      for (var task : tasks) assertThat(task.get(10, TimeUnit.SECONDS)).isTrue();
      read(a, "/search-history").andExpect(jsonPath("$.items.length()").value(1));
    } finally {
      pool.shutdownNow();
    }
  }

  private ResultActions search(Scope user, String q) throws Exception {
    return mvc.perform(
        scoped(post(BASE + "/search-history"), user)
            .contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(Map.of("q", q))));
  }

  private Scope login(String provider, String user) throws Exception {
    String token = AccountTestClient.newToken();
    var session =
        new AccountTestClient(mvc, json, TOKEN).fixture(token, provider, user, UUID.randomUUID());
    return new Scope(token, session.user().id(), session.revision());
  }

  private static <T extends AbstractMockHttpServletRequestBuilder<T>> T scoped(
      T request, Scope scope) {
    return request
        .header(HttpHeaders.AUTHORIZATION, TOKEN)
        .header("X-Session-Token", scope.session())
        .header("X-Account-Id", scope.accountId())
        .header("X-Session-Revision", scope.revision());
  }

  private ResultActions read(Scope scope, String path) throws Exception {
    return mvc.perform(scoped(get(BASE + path), scope));
  }

  private ResultActions write(Scope scope, String path, long version, Object data)
      throws Exception {
    return mvc.perform(
        scoped(put(BASE + path), scope)
            .contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(Map.of("version", version, "data", data))));
  }

  private ResultActions upload(Scope scope, String kind, byte[] bytes) throws Exception {
    return mvc.perform(
        scoped(
            multipart(BASE + "/assets/" + kind)
                .file(new MockMultipartFile("file", "test.gif", "image/gif", bytes)),
            scope));
  }

  private ResultActions updateProfile(Scope scope, Object data) throws Exception {
    return mvc.perform(
        scoped(patch(BASE + "/profile"), scope)
            .contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(data)));
  }

  private String assetId(ResultActions response) throws Exception {
    byte[] bytes =
        response.andExpect(status().isCreated()).andReturn().getResponse().getContentAsByteArray();
    return json.readTree(bytes).path("assetId").asString();
  }

  private record Scope(String session, String accountId, long revision) {}
}
