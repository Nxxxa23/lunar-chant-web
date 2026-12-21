package app.lunarchant.server.playlist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import app.lunarchant.server.SqlServerTestSchema;
import app.lunarchant.server.account.SessionView;
import app.lunarchant.server.playlist.PlaylistModels.Member;
import app.lunarchant.server.playlist.PlaylistModels.Origin;
import app.lunarchant.server.playlist.PlaylistModels.PlatformPlaylist;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotResult;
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
        "V3__account_library_and_playlist_snapshots.sql");
  }

  @Test
  void snapshotsKeepRemoteDuplicatesAndReplaceLocalAppendsWithoutChangingPlaylistIds()
      throws Exception {
    Scope scope = login("kugou");
    Track second = track("kugou", "f02", "远程曲目乙");
    Track first = track("kugou", "f01", "远程曲目甲");
    Track local = track("kugou", "f03", "本站追加");
    PlatformPlaylist list =
        playlist(
            "kugou",
            "duplicates",
            "同曲多条目",
            remote(second, "entry-A"),
            remote(first, null),
            remote(second, "entry-B"));
    PlatformPlaylist empty = playlist("kugou", "empty", "空歌单");
    SnapshotResult initial =
        save(
            scope,
            Map.of(
                "mode",
                "replaceAll",
                "items",
                List.of(list, empty),
                "favoriteTrackIds",
                List.of(second.id(), second.id(), first.id())));
    String id = initial.items().get(0).id();
    assertThat(initial.items().get(0).members()).containsExactlyElementsOf(list.members());
    assertThat(initial.items().get(0).providerOwnerUserId()).isEqualTo("test-owner");
    assertThat(initial.items().get(0).globalCollectionId()).isEqualTo("collection");
    assertThat(initial.items().get(0).syncedAt()).isEqualTo(initial.syncedAt());
    assertThat(initial.items().get(1).members()).isEmpty();
    assertThat(initial.favoriteTrackIds()).containsExactly(second.id(), first.id());

    append(scope, id, second)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.playlist.members.length()").value(3));
    append(scope, id, local)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.present").value(true));
    append(scope, id, local)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.playlist.members.length()").value(4))
        .andExpect(jsonPath("$.playlist.members[3].origin").value("LOCAL"))
        .andExpect(jsonPath("$.playlist.members[3].providerEntryId").isEmpty());

    SnapshotResult replaced =
        save(
            scope,
            Map.of(
                "mode",
                "replaceAll",
                "items",
                List.of(empty, list),
                "favoriteTrackIds",
                List.of(first.id())));
    assertThat(replaced.items())
        .extracting(PlaylistModels.Playlist::id)
        .containsExactly(initial.items().get(1).id(), id);
    assertThat(replaced.items().get(1).members()).containsExactlyElementsOf(list.members());
    assertThat(replaced.favoriteTrackIds()).containsExactly(first.id());
    assertThat(read(scope, "/me/library", PlaylistModels.Library.class).items())
        .extracting(Track::id)
        .containsExactly(second.id(), first.id(), local.id());
  }

  @Test
  void failedSnapshotRollsBackPlaylistTrackAndFavoriteChangesAndMergeTouchesOnlyNamedPlaylists()
      throws Exception {
    Scope scope = login("netease");
    Track oldTrack = track("netease", "501", "原曲目");
    Track added = track("netease", "502", "新曲目");
    PlatformPlaylist keep = playlist("netease", "one", "旧标题", remote(oldTrack, null));
    PlatformPlaylist remove = playlist("netease", "two", "将删除");
    PlatformPlaylist untouched = playlist("netease", "three", "保留");
    SnapshotResult initial =
        save(
            scope,
            Map.of(
                "mode",
                "replaceAll",
                "items",
                List.of(keep, remove, untouched),
                "favoriteTrackIds",
                List.of(oldTrack.id())));
    String originalId = initial.items().get(0).id();
    PlatformPlaylist update = playlist("netease", "one", "新标题", remote(added, null));
    PlatformPlaylist newList = playlist("netease", "four", "追加歌单");

    mvc.perform(
            body(
                put(BASE + "/playlists/snapshot"),
                scope,
                Map.of(
                    "mode",
                    "merge",
                    "items",
                    List.of(update, newList),
                    "removedProviderIds",
                    List.of("two"),
                    "favoriteTrackIds",
                    List.of(track("netease", "599", "未知曲目").id()))))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
    assertThat(read(scope, "/playlists", PlaylistModels.PlaylistList.class).items())
        .isEqualTo(initial.items());
    assertThat(read(scope, "/me/library", PlaylistModels.Library.class).items())
        .containsExactly(oldTrack);
    assertThat(read(scope, "/favorites", PlaylistModels.Favorites.class).trackIds())
        .containsExactly(oldTrack.id());

    SnapshotResult merged =
        save(
            scope,
            Map.of(
                "mode",
                "merge",
                "items",
                List.of(update, newList),
                "removedProviderIds",
                List.of("two")));
    assertThat(merged.items())
        .extracting(PlaylistModels.Playlist::providerPlaylistId)
        .containsExactly("one", "three", "four");
    assertThat(merged.items().get(0).id()).isEqualTo(originalId);
    assertThat(merged.items().get(0).members().get(0).track()).isEqualTo(added);
    assertThat(merged.favoriteTrackIds()).containsExactly(oldTrack.id());
    SnapshotResult cleared =
        save(
            scope, Map.of("mode", "replaceAll", "items", List.of(), "favoriteTrackIds", List.of()));
    assertThat(cleared.items()).isEmpty();
    assertThat(cleared.favoriteTrackIds()).isEmpty();
    assertThat(read(scope, "/me/library", PlaylistModels.Library.class).items())
        .containsExactly(oldTrack, added);
  }

  @Test
  void accountScopeProtectsAllResourcesAndOldRevisions() throws Exception {
    Scope owner = login("netease");
    Scope foreign = login("netease");
    Track track = track("netease", "901", "账号甲的歌曲");
    PlatformPlaylist item = playlist("netease", "same-remote-id", "账号甲", remote(track, null));
    String id =
        save(
                owner,
                Map.of(
                    "mode",
                    "replaceAll",
                    "items",
                    List.of(item),
                    "favoriteTrackIds",
                    List.of(track.id())))
            .items()
            .get(0)
            .id();
    SnapshotResult independent =
        save(
            foreign,
            Map.of(
                "mode",
                "replaceAll",
                "items",
                List.of(playlist("netease", "same-remote-id", "账号乙"))));
    assertThat(independent.items().get(0).id()).isNotEqualTo(id);
    mvc.perform(scoped(get(BASE + "/playlists/" + id), foreign)).andExpect(status().isNotFound());
    append(foreign, id, track).andExpect(status().isNotFound());
    mvc.perform(scoped(get(BASE + "/me/library"), foreign))
        .andExpect(jsonPath("$.items").isEmpty());
    mvc.perform(scoped(get(BASE + "/favorites"), foreign))
        .andExpect(jsonPath("$.trackIds").isEmpty());
    mvc.perform(body(put(BASE + "/favorites/" + track.id()), foreign, Map.of("present", true)))
        .andExpect(status().isNotFound());

    Scope otherProvider = confirm(owner.token(), "qq", UUID.randomUUID().toString(), owner);
    assertThat(otherProvider.revision()).isEqualTo(owner.revision() + 1);
    append(owner, id, track)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    mvc.perform(
            body(
                put(BASE + "/playlists/snapshot"),
                owner,
                Map.of("mode", "replaceAll", "items", List.of())))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    mvc.perform(scoped(get(BASE + "/playlists/" + id), otherProvider))
        .andExpect(status().isNotFound());
  }

  @Test
  void libraryUpdatesStayInPlaceAndQqFavoritesCanBeRetried() throws Exception {
    Scope scope = login("qq");
    Track first = track("qq", "aBc", "第一个");
    Track second = track("qq", "ABc", "第二个");
    Track refreshed = track("qq", "aBc", "第一个已更新");
    mvc.perform(body(put(BASE + "/me/library/tracks/" + first.id()), scope, Map.of("track", first)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.id").value(first.id()));
    var favorite = Map.of("present", true, "track", second);
    mvc.perform(body(put(BASE + "/favorites/" + second.id()), scope, favorite))
        .andExpect(status().isOk());
    mvc.perform(body(put(BASE + "/favorites/" + second.id()), scope, favorite))
        .andExpect(status().isOk());
    mvc.perform(
            body(put(BASE + "/me/library/tracks/" + first.id()), scope, Map.of("track", refreshed)))
        .andExpect(status().isOk());
    mvc.perform(
            body(
                put(BASE + "/me/library/tracks/" + second.id()), scope, Map.of("track", refreshed)))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    assertThat(read(scope, "/me/library", PlaylistModels.Library.class).items())
        .containsExactly(refreshed, second);
    assertThat(read(scope, "/favorites", PlaylistModels.Favorites.class).trackIds())
        .containsExactly(second.id());
    mvc.perform(body(put(BASE + "/favorites/" + second.id()), scope, Map.of("present", false)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.present").value(false));
    mvc.perform(body(put(BASE + "/favorites/" + second.id()), scope, Map.of("present", false)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.present").value(false));
    mvc.perform(scoped(get(BASE + "/favorites"), scope))
        .andExpect(jsonPath("$.trackIds").isEmpty());
  }

  @Test
  void twoBrowserSessionsAppendingTheSameTrackCreateOneLocalEntry() throws Exception {
    String providerUserId = UUID.randomUUID().toString();
    Scope first = confirm(UUID.randomUUID().toString(), "netease", providerUserId, null);
    Scope second = confirm(UUID.randomUUID().toString(), "netease", providerUserId, null);
    assertThat(first.accountId()).isEqualTo(second.accountId());
    String id =
        save(
                first,
                Map.of("mode", "replaceAll", "items", List.of(playlist("netease", "race", "并发"))))
            .items()
            .get(0)
            .id();
    Track track = track("netease", "700", "同一首");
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
                            append(scope, id, track).andExpect(status().isOk());
                            return null;
                          }))
              .toList();
      for (var task : tasks) {
        task.get(15, TimeUnit.SECONDS);
      }
    } finally {
      pool.shutdownNow();
    }
    mvc.perform(scoped(get(BASE + "/playlists/" + id), second))
        .andExpect(jsonPath("$.members.length()").value(1))
        .andExpect(jsonPath("$.members[0].track.id").value(track.id()))
        .andExpect(jsonPath("$.members[0].origin").value("LOCAL"));
  }

  private Scope login(String provider) throws Exception {
    return confirm(UUID.randomUUID().toString(), provider, UUID.randomUUID().toString(), null);
  }

  private Scope confirm(String token, String provider, String user, Scope previous)
      throws Exception {
    var request =
        post(BASE + "/session/confirm")
            .contentType(MediaType.APPLICATION_JSON)
            .content(
                json.writeValueAsString(
                    Map.of(
                        "attemptId",
                        UUID.randomUUID(),
                        "provider",
                        provider,
                        "providerUserId",
                        user,
                        "nickname",
                        user,
                        "vip",
                        false,
                        "credential",
                        "fixture=credential")));
    if (previous == null) {
      request.header(HttpHeaders.AUTHORIZATION, TOKEN).header("X-Session-Token", token);
    } else {
      scoped(request, previous);
    }
    var response = mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse();
    SessionView session = json.readValue(response.getContentAsByteArray(), SessionView.class);
    return new Scope(token, session.activeAccount().id(), session.revision());
  }

  private SnapshotResult save(Scope scope, Map<String, ?> snapshot) throws Exception {
    var response =
        mvc.perform(body(put(BASE + "/playlists/snapshot"), scope, snapshot))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse();
    return json.readValue(response.getContentAsByteArray(), SnapshotResult.class);
  }

  private <T> T read(Scope scope, String path, Class<T> type) throws Exception {
    var response =
        mvc.perform(scoped(get(BASE + path), scope))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse();
    return json.readValue(response.getContentAsByteArray(), type);
  }

  private ResultActions append(Scope scope, String playlistId, Track track) throws Exception {
    return mvc.perform(
        body(
            put(BASE + "/playlist-snapshots/" + playlistId + "/tracks/" + track.id()),
            scope,
            Map.of("present", true, "track", track)));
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

  private record Scope(String token, String accountId, long revision) {}
}
