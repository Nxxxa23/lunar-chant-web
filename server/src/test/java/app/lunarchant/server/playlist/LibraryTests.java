package app.lunarchant.server.playlist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import app.lunarchant.server.AccountTestClient;
import app.lunarchant.server.SqlServerTestSchema;
import app.lunarchant.server.playlist.PlaylistModels.ImportResult;
import app.lunarchant.server.playlist.PlaylistModels.Member;
import app.lunarchant.server.playlist.PlaylistModels.Origin;
import app.lunarchant.server.playlist.PlaylistModels.PlatformPlaylist;
import app.lunarchant.server.playlist.PlaylistModels.Playlist;
import app.lunarchant.server.track.Track;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashMap;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a05;MODE=MSSQLServer",
      "app.internal-token=a05-internal-test-token",
      "app.credential-key=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="
    })
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class LibraryTests {

  private static final String BASE = "/internal/v1";
  private static final String TOKEN = "Bearer a05-internal-test-token";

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
        "V6__site_users_and_platform_bindings.sql",
        "V7__site_ownership.sql",
        "V10__site_playlists.sql");
  }

  @Test
  void remoteMembersKeepOrderAndIdentityAcrossEditsRetriesAndCopies() throws Exception {
    Scope owner = login("netease");
    Track first = track("netease", "1", "晴天"),
        second = track("netease", "2", "七里香"),
        local = track("kugou", "aa", "青花瓷");
    PlatformPlaylist source =
        playlist(
            "netease", "a", "周杰伦精选", remote(first, "1"), remote(second, null), remote(first, "2"));
    UUID requestId = UUID.randomUUID();
    var initial = save(owner, source, requestId, false);
    var members = initial.playlist().members();
    assertThat(initial.favoriteTrackIds()).isEmpty();
    assertThat(members)
        .extracting(PlaylistModels.SavedMember::track)
        .containsExactly(first, second, first);
    assertThat(members).extracting(PlaylistModels.SavedMember::memberId).doesNotHaveDuplicates();
    String path = BASE + "/playlists/" + initial.playlist().id();
    mvc.perform(scoped(delete(path + "/members/" + members.get(1).memberId()), owner))
        .andExpect(status().isOk());
    mvc.perform(body(post(path + "/members"), owner, Map.of("track", local)))
        .andExpect(status().isOk());
    var replay = save(owner, source, requestId, false);
    assertThat(replay.playlist().id()).isEqualTo(initial.playlist().id());
    assertThat(replay.playlist().members())
        .extracting(PlaylistModels.SavedMember::track)
        .containsExactly(first, first, local);
    assertThat(replay.playlist().members().get(1).memberId()).isEqualTo(members.get(2).memberId());
    var copy = save(owner, source, UUID.randomUUID(), true);
    assertThat(copy.playlist().id()).isNotEqualTo(initial.playlist().id());
    assertThat(copy.playlist().title()).isEqualTo("周杰伦精选（2）");
    assertThat(copy.favoriteTrackIds()).containsExactly(first.id(), second.id());
    assertThat(copy.playlist().members())
        .extracting(PlaylistModels.SavedMember::track)
        .containsExactly(first, second, first);
    assertThat(save(owner, source, UUID.randomUUID(), true).favoriteTrackIds())
        .isEqualTo(copy.favoriteTrackIds());
    mvc.perform(scoped(delete(path), owner)).andExpect(status().isNoContent());
    attempt(owner, source, requestId, false, owner.version()).andExpect(status().isNotFound());
    assertThat(read(owner, "/playlists", PlaylistModels.PlaylistList.class).items()).hasSize(2);
    assertThat(read(owner, "/favorites", PlaylistModels.Favorites.class).trackIds()).hasSize(2);
  }

  @Test
  void receiptIsScopedToOwnerAndSourceAndRequiresCurrentAuthorization() throws Exception {
    var owner = login("netease");
    var other = login("netease");
    var id = UUID.randomUUID();
    var source =
        playlist("netease", "source-01", "导入前", remote(track("netease", "501", "原曲"), null));
    receipt(owner, id, source, owner.version()).andExpect(status().isNoContent());
    var saved = save(owner, source, id, true);
    String path = BASE + "/playlists/" + saved.playlist().id();
    mvc.perform(body(patch(path), owner, Map.of("title", "编辑后"))).andExpect(status().isOk());
    receipt(owner, id, source, owner.version())
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.playlist.id").value(saved.playlist().id()))
        .andExpect(jsonPath("$.playlist.title").value("编辑后"))
        .andExpect(jsonPath("$.favoriteTrackIds[0]").value(saved.favoriteTrackIds().get(0)));
    receipt(other, id, source, other.version()).andExpect(status().isNoContent());
    receipt(owner, UUID.randomUUID(), source, owner.version()).andExpect(status().isNoContent());
    receipt(owner, id, playlist("netease", "other", "另一张"), owner.version())
        .andExpect(status().isNoContent());
    receipt(owner, id, source, "999")
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    mvc.perform(scoped(delete(path), owner)).andExpect(status().isNoContent());
    receipt(owner, id, source, owner.version()).andExpect(status().isNotFound());
  }

  @Test
  void staleFavoriteAndMemberCannotRewriteAnotherUsersTrack() throws Exception {
    var owner = login(null);
    var other = login(null);
    Track current = track("netease", "7788", "当前曲名");
    Track stale =
        new Track(
            current.id(),
            current.provider(),
            current.providerTrackKey(),
            "旧曲名",
            List.of("旧艺人"),
            "旧专辑",
            null,
            1000L,
            Map.of());
    var list = create(owner, "原歌单", List.of(current));
    favorite(owner, current, true);
    favorite(other, stale, true);
    var second = create(other, "另一张", List.of());
    mvc.perform(
            body(
                post(BASE + "/playlists/" + second.id() + "/members"),
                other,
                Map.of("track", stale)))
        .andExpect(status().isOk());
    assertThat(read(owner, "/favorites", PlaylistModels.Favorites.class).items())
        .containsExactly(current);
    assertThat(read(owner, "/playlists/" + list.id(), Playlist.class)).isEqualTo(list);
  }

  @Test
  void zeroBindingAllowsMixedPlaylistsButOtherUsersCannotAccessThem() throws Exception {
    var owner = login(null);
    var other = login(null);
    Track n = track("netease", "87", "同曲"), k = track("kugou", "88", "同曲");
    var list = create(owner, "混合", List.of(n, k, n));
    String path = BASE + "/playlists/" + list.id();
    assertThat(list.provider()).isNull();
    assertThat(list.members())
        .extracting(PlaylistModels.SavedMember::track)
        .containsExactly(n, k, n);
    mvc.perform(body(patch(path), owner, Map.of("title", "新版")))
        .andExpect(jsonPath("$.title").value("新版"));
    mvc.perform(scoped(get(path), other)).andExpect(status().isNotFound());
    mvc.perform(scoped(delete(path), other)).andExpect(status().isNotFound());
    mvc.perform(body(post(path + "/members"), other, Map.of("track", n)))
        .andExpect(status().isNotFound());
    mvc.perform(scoped(delete(path + "/members/" + list.members().get(0).memberId()), other))
        .andExpect(status().isNotFound());
    mvc.perform(body(post(path + "/members"), owner, Map.of("track", n)))
        .andExpect(jsonPath("$.members.length()").value(4));
    assertThat(read(other, "/me/library", PlaylistModels.Library.class).items()).isEmpty();
    assertThat(read(owner, "/me/library", PlaylistModels.Library.class).items())
        .containsExactly(n, k);
  }

  @Test
  void appendsBatchInOrderAndRejectsInvalidOrForeignBatches() throws Exception {
    var owner = login(null);
    var other = login(null);
    Track first = track("netease", "51", "第一首");
    Track second = track("kugou", "52", "第二首");
    Track last = track("netease", "53", "最后一首");
    Track invalid = track("netease", "bad", "无效曲目");
    var initial = create(owner, "原歌单", List.of(first, second, first));
    String path = "/playlists/" + initial.id();
    mvc.perform(
            scoped(delete(BASE + path + "/members/" + initial.members().get(1).memberId()), owner))
        .andExpect(status().isOk());
    var remaining = read(owner, path, Playlist.class);
    String members = BASE + path + "/members";
    mvc.perform(body(post(members), other, Map.of("tracks", List.of(second, last))))
        .andExpect(status().isNotFound());
    mvc.perform(body(post(members), owner, Map.of("tracks", List.of(last, invalid))))
        .andExpect(status().isBadRequest());
    assertThat(read(owner, path, Playlist.class)).isEqualTo(remaining);
    assertThat(read(owner, "/me/library", PlaylistModels.Library.class).items())
        .doesNotContain(last);
    mvc.perform(body(post(members), owner, Map.of("tracks", List.of(second, last))))
        .andExpect(status().isOk());
    var saved = read(owner, path, Playlist.class).members();
    assertThat(saved.subList(0, 2)).isEqualTo(remaining.members());
    assertThat(saved)
        .extracting(PlaylistModels.SavedMember::track)
        .containsExactly(first, first, second, last);
    assertThat(read(owner, "/me/library", PlaylistModels.Library.class).items())
        .containsExactly(first, second, last);
  }

  @Test
  void invalidMemberAndStaleAuthorizationLeaveNoImportRows() throws Exception {
    var owner = login("netease");
    Track first = track("netease", "34", "第一首");
    Track invalid = track("netease", "non-numeric", "坏数据");
    UUID id = UUID.randomUUID();
    var bad = playlist("netease", "wrong", "标题", remote(first, null), remote(invalid, null));
    attempt(owner, bad, id, true, owner.version()).andExpect(status().isBadRequest());
    var good = playlist("netease", "wrong", "标题", remote(first, null));
    attempt(owner, good, id, true, "999").andExpect(status().isConflict());
    assertThat(read(owner, "/playlists", PlaylistModels.PlaylistList.class).items()).isEmpty();
    assertThat(read(owner, "/favorites", PlaylistModels.Favorites.class).items()).isEmpty();
    assertThat(read(owner, "/me/library", PlaylistModels.Library.class).items()).isEmpty();
    assertThat(save(owner, good, id, true).playlist().title()).isEqualTo("标题");
  }

  @Test
  void favoriteWritesAreIdempotentAndKeepPlatformIdentity() throws Exception {
    var user = login(null);
    var first = track("qq", "aBc", "歌");
    var second = track("qq", "ABc", "歌");
    var third = track("kugou", "abc", "歌");
    create(user, "同名", List.of(first, third));
    for (var song : List.of(first, second, third, second)) favorite(user, song, true);
    assertThat(read(user, "/favorites", PlaylistModels.Favorites.class).items())
        .containsExactly(third, second, first);
    favorite(user, first, false);
    favorite(user, first, false);
    assertThat(read(user, "/favorites", PlaylistModels.Favorites.class).items())
        .containsExactly(third, second);
    assertThat(read(user, "/playlists", PlaylistModels.PlaylistList.class).items().get(0).members())
        .hasSize(2);
    mvc.perform(
            body(
                put(BASE + "/favorites/" + first.id()),
                user,
                Map.of("track", second, "present", true)))
        .andExpect(status().isBadRequest());
  }

  @Test
  void concurrentImportRetriesCreateOneCopy() throws Exception {
    var owner = login("kugou");
    var source = playlist("kugou", "p", "并发", remote(track("kugou", "abc", "一首"), null));
    var id = UUID.randomUUID();
    var barrier = new CyclicBarrier(2);
    var pool = Executors.newFixedThreadPool(2);
    try {
      java.util.concurrent.Callable<String> job =
          () -> {
            barrier.await(10, TimeUnit.SECONDS);
            return save(owner, source, id, true).playlist().id();
          };
      var first = pool.submit(job);
      var second = pool.submit(job);
      assertThat(first.get(15, TimeUnit.SECONDS)).isEqualTo(second.get(15, TimeUnit.SECONDS));
      assertThat(read(owner, "/playlists", PlaylistModels.PlaylistList.class).items()).hasSize(1);
    } finally {
      pool.shutdownNow();
    }
  }

  private Scope login(String provider) throws Exception {
    String token = AccountTestClient.newToken();
    var client = new AccountTestClient(mvc, json, TOKEN);
    var view =
        provider == null
            ? client.register(token, "test" + token.substring(0, 8))
            : client.fixture(token, provider, UUID.randomUUID().toString(), UUID.randomUUID());
    return new Scope(
        token,
        view.user().id(),
        view.revision(),
        provider == null ? null : view.accounts().get(0).id(),
        provider == null ? null : view.accounts().get(0).credentialVersion());
  }

  private ResultActions receipt(Scope scope, UUID id, PlatformPlaylist list, String version)
      throws Exception {
    return mvc.perform(
        body(
            post(BASE + "/playlists/import/receipt"),
            scope,
            new PlaylistModels.ImportReceipt(
                id, list.provider(), list.providerPlaylistId(), true, scope.binding(), version)));
  }

  private ResultActions attempt(
      Scope scope, PlatformPlaylist list, UUID id, boolean favorites, String version)
      throws Exception {
    return mvc.perform(
        body(
            post(BASE + "/playlists/import"),
            scope,
            Map.of(
                "playlist",
                list,
                "requestId",
                id,
                "includeFavorites",
                favorites,
                "accountId",
                scope.binding(),
                "credentialVersion",
                version)));
  }

  private ImportResult save(Scope scope, PlatformPlaylist list, UUID id, boolean favorites)
      throws Exception {
    return json.readValue(
        attempt(scope, list, id, favorites, scope.version())
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsByteArray(),
        ImportResult.class);
  }

  private Playlist create(Scope scope, String title, List<Track> tracks) throws Exception {
    return json.readValue(
        mvc.perform(
                body(post(BASE + "/playlists"), scope, Map.of("title", title, "tracks", tracks)))
            .andExpect(status().isCreated())
            .andReturn()
            .getResponse()
            .getContentAsByteArray(),
        Playlist.class);
  }

  private void favorite(Scope scope, Track track, boolean present) throws Exception {
    mvc.perform(
            body(
                put(BASE + "/favorites/" + track.id()),
                scope,
                Map.of("track", track, "present", present)))
        .andExpect(jsonPath("$.present").value(present));
  }

  private <T> T read(Scope scope, String path, Class<T> type) throws Exception {
    var response =
        mvc.perform(scoped(get(BASE + path), scope))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse();
    return json.readValue(response.getContentAsByteArray(), type);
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

  private static Track track(String provider, String key, String title) {
    String id =
        provider
            + ":"
            + Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString(key.getBytes(StandardCharsets.UTF_8));
    Map<String, Object> providerData =
        new LinkedHashMap<>(Map.of("rank", 1, "mixSongId", "fixture"));
    providerData.put("empty", null);
    return new Track(id, provider, key, title, List.of("测试艺人"), null, null, 180_000L, providerData);
  }

  private static PlatformPlaylist playlist(
      String provider, String id, String title, Member... members) {
    return new PlatformPlaylist(
        provider, id, "test-owner", "collection", title, "描述", null, List.of(members));
  }

  private static Member remote(Track track, String entryId) {
    return new Member(track, entryId, Origin.REMOTE);
  }

  private record Scope(
      String token, String accountId, long revision, String binding, String version) {}
}
