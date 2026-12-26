package app.lunarchant.server.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import app.lunarchant.server.AccountTestClient;
import app.lunarchant.server.SqlServerTestSchema;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a02;MODE=MSSQLServer",
      "app.internal-token=a02-internal-test-token",
      "app.credential-key=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
      "app.credential-key-version=3"
    })
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountSessionTests {
  private static final String BASE = "/internal/v1/session";
  @Autowired private DataSource dataSource;
  @Autowired private JdbcTemplate jdbc;
  @Autowired private CredentialCipher cipher;
  @Autowired private JsonMapper json;
  @Autowired private MockMvc mvc;
  private AccountTestClient client;

  @BeforeAll
  void createSchema() throws Exception {
    SqlServerTestSchema.migrate(
        dataSource,
        "V1__account_session_and_track.sql",
        "V2__session_confirmation_and_account_order.sql",
        "V6__site_users_and_platform_bindings.sql",
        "V7__site_ownership.sql");
    client = new AccountTestClient(mvc, json, "Bearer a02-internal-test-token");
  }

  @Test
  void registrationAndLoginUseIndependentSessionsAndCaseInsensitiveUsernames() throws Exception {
    String one = AccountTestClient.newToken();
    String two = AccountTestClient.newToken();
    SessionView registered = client.register(one, "MoonListener");
    assertThat(registered.user().username()).isEqualTo("MoonListener");
    assertThat(registered.accounts()).isEmpty();
    assertThat(UUID.fromString(registered.user().storageKey())).isNotNull();
    assertThat(client.session(one)).isEqualTo(registered);
    client
        .authenticate("register", two, "moonlistener", AccountTestClient.PASSWORD)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("USERNAME_TAKEN"));
    String invalid = "wrong password";
    for (String username : new String[] {"moonlistener", "unknown_user"}) {
      client
          .authenticate("login", two, username, invalid)
          .andExpect(status().isUnauthorized())
          .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
    }
    SessionView signedIn = client.login(two, "MOONLISTENER");
    assertThat(signedIn.user()).isEqualTo(registered.user());
    assertThat(signedIn.revision()).isGreaterThan(registered.revision());
    assertThat(
            jdbc.queryForObject(
                "SELECT password_hash FROM lunarchant.site_user WHERE username_key = 'moonlistener'",
                String.class))
        .startsWith("$argon2id$v=19$m=19456,t=2,p=1$");
    mvc.perform(client.headers(delete(BASE), one, null)).andExpect(status().isNoContent());
    mvc.perform(client.headers(delete(BASE), one, null)).andExpect(status().isNoContent());
    assertThat(client.session(one)).isEqualTo(SessionView.VISITOR);
    assertThat(client.session(two)).isEqualTo(signedIn);
  }

  @Test
  void bindingsAreSharedAndReleasedOnUnbindWithoutChangingEitherSession() throws Exception {
    String one = AccountTestClient.newToken(),
        two = AccountTestClient.newToken(),
        other = AccountTestClient.newToken();
    SessionView initial = client.register(one, "two_browsers");
    SessionView first = bind(one, initial, "netease", "two-browsers-first");
    SessionView added = bind(one, first, "kugou", "two-browsers-second");
    assertThat(added.revision()).isEqualTo(initial.revision());
    assertThat(added.bindingRevision()).isEqualTo(2);
    SessionView otherUser = client.register(other, "other_browser");
    SessionView second = client.login(two, "two_browsers");
    assertThat(second.accounts()).hasSize(2).isEqualTo(added.accounts());
    String id = first.accounts().get(0).id();
    String path = BASE + "/accounts/" + id;
    mvc.perform(client.headers(delete(path), one, first)).andExpect(status().isConflict());
    SessionView detached = client.read(mvc.perform(client.headers(delete(path), two, second)), 200);
    assertThat(detached.revision()).isEqualTo(second.revision());
    assertThat(client.session(one).accounts())
        .extracting(AccountSummary::provider)
        .containsExactly("kugou");
    assertThat(client.session(one).revision()).isEqualTo(added.revision());
    mvc.perform(client.headers(get(BASE + "/credential?provider=netease"), one, added))
        .andExpect(status().isConflict());
    mvc.perform(client.headers(get(BASE + "/credential?provider=kugou"), one, added))
        .andExpect(status().isOk());
    SessionView claimed = bind(other, otherUser, "netease", "two-browsers-first");
    assertThat(claimed.accounts().get(0).id()).isEqualTo(id);
    assertThat(claimed.accounts().get(0).credentialVersion()).isEqualTo("3");
    mvc.perform(
            client.headers(
                client.body(
                    post(BASE + "/credential/expire"),
                    Map.of("accountId", id, "credentialVersion", "1")),
                one,
                added))
        .andExpect(status().isNoContent());
    assertThat(client.session(other)).isEqualTo(claimed);
  }

  @Test
  void confirmationReplayUsesCommittedStateAndRejectsChangedOrRevokedSessions() throws Exception {
    String token = AccountTestClient.newToken();
    String other = AccountTestClient.newToken();
    SessionView initial = client.register(token, "confirm_replay");
    SessionView otherUser = client.register(other, "confirm_other");
    UUID attempt = UUID.randomUUID();
    SessionView confirmed =
        client.read(client.confirm(token, initial, attempt, "netease", "replay", null), 200);
    assertThat(client.read(client.confirm(token, initial, attempt, "netease", "replay", null), 200))
        .isEqualTo(confirmed);
    client
        .confirm(other, otherUser, attempt, "netease", "replay", null)
        .andExpect(status().isForbidden());
    assertThat(
            jdbc.queryForObject(
                "SELECT COUNT(*) FROM lunarchant.platform_binding_confirmation WHERE attempt_id = ?",
                Integer.class,
                attempt.toString()))
        .isEqualTo(1);
    bind(token, confirmed, "kugou", "replay-list-change");
    client
        .confirm(token, initial, attempt, "netease", "replay", null)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    mvc.perform(client.headers(delete(BASE), token, null)).andExpect(status().isNoContent());
    client
        .confirm(token, initial, UUID.randomUUID(), "netease", "replay", null)
        .andExpect(status().isUnauthorized());
    client
        .confirm(other, otherUser, UUID.randomUUID(), "netease", "replay", null)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("PLATFORM_ACCOUNT_OWNED"));
  }

  @Test
  void credentialVersionPreventsAStaleRejectionFromInvalidatingNewAuthorization() throws Exception {
    String token = AccountTestClient.newToken();
    SessionView initial = client.register(token, "credential_case");
    SessionView first = bind(token, initial, "netease", "credential-account");
    String id = first.accounts().get(0).id();
    mvc.perform(client.headers(get(BASE + "/credential?provider=netease"), token, first))
        .andExpect(jsonPath("$.credential").value("fixture=platform-cookie"))
        .andExpect(jsonPath("$.credentialVersion").value("1"));
    client
        .confirm(token, first, UUID.randomUUID(), "netease", "wrong-user", id)
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("PLATFORM_ACCOUNT_MISMATCH"));
    SessionView renewed =
        client.read(
            client.confirm(token, first, UUID.randomUUID(), "netease", "credential-account", id),
            200);
    mvc.perform(
            client.headers(
                client.body(
                    post(BASE + "/credential/expire"),
                    Map.of("accountId", id, "credentialVersion", "1")),
                token,
                renewed))
        .andExpect(status().isNoContent());
    assertThat(client.session(token)).isEqualTo(renewed);
    mvc.perform(
            client.headers(
                client.body(
                    post(BASE + "/credential/expire"),
                    Map.of("accountId", id, "credentialVersion", "2")),
                token,
                renewed))
        .andExpect(status().isNoContent());
    SessionView expired = client.session(token);
    assertThat(expired.accounts().get(0).id()).isEqualTo(id);
    assertThat(expired.accounts().get(0).authorizationStatus()).isEqualTo("REAUTH_REQUIRED");
    assertThat(expired.revision()).isEqualTo(renewed.revision());
    mvc.perform(client.headers(get(BASE + "/credential?provider=netease"), token, expired))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("PLATFORM_REAUTH_REQUIRED"));
    assertThat(client.login(AccountTestClient.newToken(), "credential_case").accounts())
        .isEqualTo(expired.accounts());
  }

  @Test
  void onlyOneIdentityPerPlatformAndExplicitReauthorization() throws Exception {
    String token = AccountTestClient.newToken();
    SessionView current =
        bind(token, client.register(token, "binding_limit"), "netease", "limit-account-0");
    String id = current.accounts().get(0).id();
    for (String target : new String[] {"limit-account-0", "limit-new"}) {
      client
          .confirm(token, current, UUID.randomUUID(), "netease", target, null)
          .andExpect(status().isConflict())
          .andExpect(jsonPath("$.code").value("PLATFORM_ACCOUNT_LIMIT"));
    }
    assertThat(client.session(token)).isEqualTo(current);
    SessionView refreshed =
        client.read(
            client.confirm(token, current, UUID.randomUUID(), "netease", "limit-account-0", id),
            200);
    assertThat(refreshed.accounts()).hasSize(1);
    assertThat(refreshed.accounts().get(0).id()).isEqualTo(id);
    assertThat(refreshed.revision()).isEqualTo(current.revision());
  }

  @Test
  void storedCredentialsRequireTheOriginalOwnerAccountAndKeyVersion() throws Exception {
    String token = AccountTestClient.newToken();
    SessionView initial = client.register(token, "cipher_context");
    SessionView bound = bind(token, initial, "netease", "cipher-account");
    long ownerId = Long.parseLong(bound.user().id());
    long accountId = Long.parseLong(bound.accounts().get(0).id());
    byte[] stored =
        jdbc.queryForObject(
            "SELECT credential_ciphertext FROM lunarchant.platform_binding WHERE account_id = ?",
            byte[].class,
            accountId);
    assertThat(cipher.decrypt(stored, 3, ownerId, accountId)).isEqualTo("fixture=platform-cookie");
    assertThatThrownBy(() -> cipher.decrypt(stored, 3, ownerId + 1, accountId))
        .isInstanceOf(IllegalStateException.class);
    assertThatThrownBy(() -> cipher.decrypt(stored, 3, ownerId, accountId + 1))
        .isInstanceOf(IllegalStateException.class);
    assertThatThrownBy(() -> cipher.decrypt(stored, 2, ownerId, accountId))
        .isInstanceOf(IllegalStateException.class);
  }

  @Test
  void concurrentClaimsOfTheSamePlatformIdentityLeaveOneOwner() throws Exception {
    String one = AccountTestClient.newToken();
    String two = AccountTestClient.newToken();
    SessionView first = client.register(one, "race_user1");
    SessionView second = client.register(two, "race_user2");
    var ready = new CyclicBarrier(2);
    var pool = Executors.newFixedThreadPool(2);
    try {
      var a =
          pool.submit(
              () -> {
                ready.await(10, TimeUnit.SECONDS);
                return claim(one, first);
              });
      var b =
          pool.submit(
              () -> {
                ready.await(10, TimeUnit.SECONDS);
                return claim(two, second);
              });
      assertThat(new int[] {a.get(15, TimeUnit.SECONDS), b.get(15, TimeUnit.SECONDS)})
          .containsExactlyInAnyOrder(200, 409);
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void playbackAccessChecksTheSelectedBindingAcrossBrowsers() throws Exception {
    String desktop = AccountTestClient.newToken(), phone = AccountTestClient.newToken();
    var initial = client.register(desktop, "playback_scope");
    var web = bind(desktop, bind(desktop, initial, "netease", "web-a"), "kugou", "web-b");
    var mobile = client.login(phone, "playback_scope");
    var a =
        web.accounts().stream()
            .filter(c -> c.provider().equals("netease"))
            .findFirst()
            .orElseThrow();
    var b =
        web.accounts().stream().filter(c -> c.provider().equals("kugou")).findFirst().orElseThrow();
    credential(phone, mobile, a).andExpect(status().isOk());
    credential(desktop, web, b).andExpect(status().isOk());
    mvc.perform(
            client.headers(
                client.body(
                    post(BASE + "/credential/expire"),
                    Map.of("accountId", a.id(), "credentialVersion", a.credentialVersion())),
                phone,
                mobile))
        .andExpect(status().isNoContent());
    credential(desktop, web, a).andExpect(jsonPath("$.code").value("PLATFORM_REAUTH_REQUIRED"));
    credential(desktop, web, b).andExpect(status().isOk());
    var updated =
        client.read(
            client.confirm(
                phone, client.session(phone), UUID.randomUUID(), "netease", "web-a", a.id()),
            200);
    credential(desktop, web, a).andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    credential(phone, updated, b).andExpect(status().isOk());
    var detached =
        client.read(
            mvc.perform(client.headers(delete(BASE + "/accounts/" + a.id()), phone, updated)), 200);
    bind(phone, detached, "netease", "web-c");
    credential(desktop, web, a).andExpect(jsonPath("$.code").value("ACCOUNT_CHANGED"));
    credential(desktop, web, b).andExpect(status().isOk());
    mvc.perform(client.headers(delete(BASE), desktop, web)).andExpect(status().isNoContent());
    credential(desktop, web, b).andExpect(status().isUnauthorized());
    credential(phone, updated, b).andExpect(status().isOk());
  }

  private org.springframework.test.web.servlet.ResultActions credential(
      String token, SessionView session, AccountSummary source) throws Exception {
    return mvc.perform(
        client.headers(
            get(BASE + "/credential")
                .param("provider", source.provider())
                .header("X-Platform-Account-Id", source.id())
                .header("X-Credential-Version", source.credentialVersion()),
            token,
            session));
  }

  private int claim(String token, SessionView view) throws Exception {
    return client
        .confirm(token, view, UUID.randomUUID(), "netease", "concurrent-claim", null)
        .andReturn()
        .getResponse()
        .getStatus();
  }

  private SessionView bind(String token, SessionView view, String provider, String platformId)
      throws Exception {
    return client.read(
        client.confirm(token, view, UUID.randomUUID(), provider, platformId, null), 200);
  }
}
