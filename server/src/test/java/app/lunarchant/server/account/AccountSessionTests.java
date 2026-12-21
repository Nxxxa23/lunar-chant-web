package app.lunarchant.server.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import app.lunarchant.server.internal.ApiFailure;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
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
  private static final String BROWSER_ONE = "synthetic-a02-browser-one";
  private static final String BROWSER_TWO = "synthetic-a02-browser-two";
  private static final String CREDENTIAL = "fixture=platform-cookie";

  @Autowired private DataSource dataSource;
  @Autowired private AccountSessionGuard guard;
  @Autowired private JdbcTemplate jdbc;
  @Autowired private JsonMapper json;
  @Autowired private MockMvc mvc;
  @Autowired private PlatformTransactionManager transactionManager;

  @BeforeAll
  void createSchema() throws Exception {
    jdbc.execute("CREATE SCHEMA lunarchant");
    try (Connection connection = dataSource.getConnection()) {
      for (String migration :
          new String[] {
            "V1__account_session_and_track.sql", "V2__session_confirmation_and_account_order.sql"
          }) {
        String sql =
            new ClassPathResource("db/migration/" + migration)
                .getContentAsString(StandardCharsets.UTF_8)
                .replace(" COLLATE Latin1_General_100_BIN2", "")
                .replace(" UNIQUE NONCLUSTERED", " UNIQUE")
                .replaceAll("CONSTRAINT DF_\\w+ DEFAULT", "DEFAULT")
                .replace("SYSUTCDATETIME()", "CURRENT_TIMESTAMP");
        ScriptUtils.executeSqlScript(
            connection, new ByteArrayResource(sql.getBytes(StandardCharsets.UTF_8)));
      }
    }
  }

  @BeforeEach
  void removeSessionsAndAccounts() {
    jdbc.update("DELETE FROM lunarchant.auth_confirmation");
    jdbc.update("DELETE FROM lunarchant.session_account");
    jdbc.update("DELETE FROM lunarchant.web_session");
    jdbc.update("DELETE FROM lunarchant.music_account");
  }

  @Test
  void confirmationIsBoundToTheTokenAndOnlyTheInternalCredentialRouteRevealsTheCredential()
      throws Exception {
    UUID attempt = UUID.randomUUID();
    ConfirmSession input = input(attempt, "qq", "test-mid-owner", "测试账号", CREDENTIAL);
    SessionView first = confirm(BROWSER_ONE, input);
    assertThat(first.revision()).isEqualTo(1);
    assertThat(first.activeAccount().provider()).isEqualTo("qq");
    assertThat(confirm(BROWSER_ONE, input)).isEqualTo(first);
    error(mvc.perform(confirmation(BROWSER_TWO, input)), 403, "ACCOUNT_ACCESS_DENIED");
    assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM lunarchant.web_session", Integer.class))
        .isEqualTo(1);
    assertThat(
            jdbc.queryForObject("SELECT COUNT(*) FROM lunarchant.auth_confirmation", Integer.class))
        .isEqualTo(1);
    assertThat(jdbc.queryForObject("SELECT token_hash FROM lunarchant.web_session", byte[].class))
        .containsExactly(AccountSessionGuard.tokenHash(BROWSER_ONE));
    assertThat(
            jdbc.queryForObject(
                "SELECT credential_key_version FROM lunarchant.session_account", Integer.class))
        .isEqualTo(3);
    byte[] stored =
        jdbc.queryForObject(
            "SELECT credential_ciphertext FROM lunarchant.session_account", byte[].class);
    assertThat(new String(stored, StandardCharsets.UTF_8)).doesNotContain(CREDENTIAL);

    String id = first.activeAccount().id();
    mvc.perform(scoped(get(BASE + "/active-credential"), BROWSER_ONE, id, 1))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.accountId").value(id))
        .andExpect(jsonPath("$.provider").value("qq"))
        .andExpect(jsonPath("$.credential").value(CREDENTIAL));
    mvc.perform(internal(get(BASE), BROWSER_ONE))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.activeAccount.credential").doesNotExist())
        .andExpect(jsonPath("$.accounts[0].credential").doesNotExist());
  }

  @Test
  void
      repeatedAuthorizationRefreshesTheProfileAndCredentialWhileOtherBrowsersHaveTheirOwnAssociations()
          throws Exception {
    ConfirmSession firstAttempt = input(UUID.randomUUID(), "netease", "42", "旧昵称", "fixture=old");
    SessionView first = confirm(BROWSER_ONE, firstAttempt);
    SessionView secondBrowser =
        confirm(BROWSER_TWO, input(UUID.randomUUID(), "netease", "42", "新昵称", "fixture=other"));
    String id = first.activeAccount().id();
    assertThat(secondBrowser.activeAccount().id()).isEqualTo(id);
    SessionView refreshed =
        confirm(BROWSER_ONE, input(UUID.randomUUID(), "netease", "42", "新昵称", CREDENTIAL));
    assertThat(refreshed.activeAccount().nickname()).isEqualTo("新昵称");
    assertThat(refreshed.accounts()).hasSize(1);
    assertThat(refreshed.revision()).isEqualTo(2);
    assertThat(confirm(BROWSER_ONE, firstAttempt)).isEqualTo(first);
    assertThat(read(mvc.perform(internal(get(BASE), BROWSER_ONE)))).isEqualTo(refreshed);
    mvc.perform(scoped(get(BASE + "/active-credential"), BROWSER_ONE, id, 2))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.credential").value(CREDENTIAL));
    mvc.perform(scoped(get(BASE + "/active-credential"), BROWSER_TWO, id, 1))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.credential").value("fixture=other"));
  }

  @Test
  void switchesRemovesAndLogsOutWithRevisionAndAccountChecks() throws Exception {
    ConfirmSession login = input(UUID.randomUUID(), "netease", "1", "网易云", CREDENTIAL);
    String netease = confirm(BROWSER_ONE, login).activeAccount().id();
    String kugou =
        confirm(BROWSER_ONE, input(UUID.randomUUID(), "kugou", "1", "酷狗", CREDENTIAL))
            .activeAccount()
            .id();
    String foreign =
        confirm(BROWSER_TWO, input(UUID.randomUUID(), "qq", "2", "别的账号", CREDENTIAL))
            .activeAccount()
            .id();

    error(mvc.perform(switchAccount(BROWSER_ONE, kugou, 2, foreign)), 403, "ACCOUNT_ACCESS_DENIED");
    error(
        mvc.perform(switchAccount(BROWSER_ONE, kugou, 2, "9223372036854775808")),
        400,
        "INVALID_REQUEST");
    SessionView switched = read(mvc.perform(switchAccount(BROWSER_ONE, kugou, 2, netease)));
    assertThat(switched.revision()).isEqualTo(3);
    assertThat(switched.accounts()).extracting(AccountSummary::id).containsExactly(netease, kugou);
    error(
        mvc.perform(scoped(delete(BASE + "/accounts/" + kugou), BROWSER_ONE, kugou, 2)),
        409,
        "ACCOUNT_CHANGED");
    error(
        mvc.perform(scoped(get(BASE + "/active-credential"), BROWSER_ONE, kugou, 3)),
        409,
        "ACCOUNT_CHANGED");

    SessionView removed =
        read(mvc.perform(scoped(delete(BASE + "/accounts/" + netease), BROWSER_ONE, netease, 3)));
    assertThat(removed.activeAccount()).isNull();
    assertThat(removed.revision()).isEqualTo(4);
    assertThat(removed.accounts()).extracting(AccountSummary::id).containsExactly(kugou);
    error(mvc.perform(switchAccount(BROWSER_ONE, netease, 4, kugou)), 409, "ACCOUNT_CHANGED");
    error(
        mvc.perform(scoped(get(BASE + "/active-credential"), BROWSER_ONE, null, 4)),
        403,
        "ACCOUNT_ACCESS_DENIED");
    SessionView restored = read(mvc.perform(switchAccount(BROWSER_ONE, null, 4, kugou)));
    assertThat(restored.activeAccount().id()).isEqualTo(kugou);
    mvc.perform(scoped(delete(BASE), BROWSER_ONE, kugou, 5)).andExpect(status().isNoContent());
    assertThat(read(mvc.perform(internal(get(BASE), BROWSER_ONE)))).isEqualTo(SessionView.VISITOR);
    error(mvc.perform(confirmation(BROWSER_ONE, login)), 401, "SESSION_EXPIRED");
    error(mvc.perform(scoped(delete(BASE), BROWSER_ONE, kugou, 5)), 401, "SESSION_EXPIRED");
    assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM lunarchant.music_account", Integer.class))
        .isEqualTo(3);
    assertThat(
            jdbc.queryForObject("SELECT COUNT(*) FROM lunarchant.session_account", Integer.class))
        .isEqualTo(1);
  }

  @Test
  void visitorRevisionValidationAndWriteGuardHandleAnExpiredOrChangedAccount() throws Exception {
    assertThat(read(mvc.perform(internal(get(BASE), null)))).isEqualTo(SessionView.VISITOR);
    mvc.perform(get(BASE))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.code").value("INTERNAL_UNAUTHORIZED"));
    ConfirmSession input = input(UUID.randomUUID(), "kugou", "123", "酷狗", CREDENTIAL);
    String id = confirm(BROWSER_ONE, input).activeAccount().id();
    error(
        mvc.perform(internal(delete(BASE), BROWSER_ONE).header(SessionHeaders.ACCOUNT, id)),
        400,
        "INVALID_REQUEST");
    SessionHeaders previous = new SessionHeaders(BROWSER_ONE, id, "1");
    assertThat(guard.requireActiveAccount(previous).accountId()).isEqualTo(Long.parseLong(id));
    TransactionTemplate txn = new TransactionTemplate(transactionManager);
    var locked = txn.execute(result -> guard.lockActiveAccountForWrite(previous));
    assertThat(locked).isEqualTo(guard.requireActiveAccount(previous));
    confirm(BROWSER_ONE, input(UUID.randomUUID(), "netease", "321", "网易云", CREDENTIAL));
    assertThatThrownBy(() -> txn.execute(result -> guard.lockActiveAccountForWrite(previous)))
        .isInstanceOf(ApiFailure.class)
        .hasMessageContaining("revision changed");
    jdbc.update(
        "UPDATE lunarchant.web_session SET expires_at = ?", LocalDateTime.of(2000, 1, 1, 0, 0));
    assertThat(read(mvc.perform(internal(get(BASE), BROWSER_ONE)))).isEqualTo(SessionView.VISITOR);
    error(
        mvc.perform(scoped(get(BASE + "/active-credential"), BROWSER_ONE, id, 1)),
        401,
        "SESSION_EXPIRED");
    error(mvc.perform(confirmation(BROWSER_ONE, input)), 401, "SESSION_EXPIRED");
    error(
        mvc.perform(
            confirmation(
                BROWSER_TWO, input(UUID.randomUUID(), "kugou", "legacy-kugou", "旧占位", CREDENTIAL))),
        400,
        "INVALID_REQUEST");
  }

  @Test
  void keepsTheEightMostRecentlyUsedAccountsFromTheDesktopBehavior() throws Exception {
    SessionView result = SessionView.VISITOR;
    for (int i = 0; i < 9; i++) {
      result =
          confirm(
              BROWSER_ONE,
              input(UUID.randomUUID(), "netease", Integer.toString(i), "账号" + i, CREDENTIAL));
    }
    assertThat(result.accounts())
        .extracting(AccountSummary::providerUserId)
        .containsExactly("8", "7", "6", "5", "4", "3", "2", "1");
    assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM lunarchant.music_account", Integer.class))
        .isEqualTo(9);
  }

  @Test
  void guardedConfirmationRejectsAnOlderBrowserRevisionWithoutOverwritingTheLogin()
      throws Exception {
    ConfirmSession first = input(UUID.randomUUID(), "netease", "a03-1", "首次登录", CREDENTIAL);
    SessionView original =
        read(mvc.perform(confirmation(BROWSER_ONE, first).header(SessionHeaders.REVISION, "0")));
    String current = original.activeAccount().id();
    ConfirmSession next = input(UUID.randomUUID(), "kugou", "a03-2", "当前登录", CREDENTIAL);
    SessionView latest =
        read(
            mvc.perform(
                confirmation(BROWSER_ONE, next)
                    .header(SessionHeaders.REVISION, "1")
                    .header(SessionHeaders.ACCOUNT, current)));

    ConfirmSession stale = input(UUID.randomUUID(), "qq", "a03-3", "迟到登录", CREDENTIAL);
    error(
        mvc.perform(
            confirmation(BROWSER_ONE, stale)
                .header(SessionHeaders.REVISION, "1")
                .header(SessionHeaders.ACCOUNT, current)),
        409,
        "ACCOUNT_CHANGED");
    assertThat(
            read(
                mvc.perform(confirmation(BROWSER_ONE, first).header(SessionHeaders.REVISION, "0"))))
        .isEqualTo(original);
    assertThat(read(mvc.perform(internal(get(BASE), BROWSER_ONE)))).isEqualTo(latest);
    assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM lunarchant.music_account", Integer.class))
        .isEqualTo(2);
  }

  @Test
  void concurrentRetriesCreateOneConfirmationAndReturnTheSameRevision() throws Exception {
    var threads = Executors.newFixedThreadPool(2);
    CyclicBarrier start = new CyclicBarrier(2);
    ConfirmSession input = input(UUID.randomUUID(), "netease", "456", "测试账号", CREDENTIAL);
    try {
      var first =
          threads.submit(
              () -> {
                start.await(5, TimeUnit.SECONDS);
                return confirm(BROWSER_ONE, input);
              });
      var second =
          threads.submit(
              () -> {
                start.await(5, TimeUnit.SECONDS);
                return confirm(BROWSER_ONE, input);
              });
      assertThat(first.get(12, TimeUnit.SECONDS)).isEqualTo(second.get(12, TimeUnit.SECONDS));
      assertThat(
              jdbc.queryForObject(
                  "SELECT COUNT(*) FROM lunarchant.auth_confirmation", Integer.class))
          .isEqualTo(1);
      assertThat(
              jdbc.queryForObject("SELECT COUNT(*) FROM lunarchant.session_account", Integer.class))
          .isEqualTo(1);
    } finally {
      threads.shutdownNow();
    }
  }

  private SessionView confirm(String token, ConfirmSession input) throws Exception {
    return read(
        mvc.perform(confirmation(token, input))
            .andExpect(jsonPath("$.activeAccount.credential").doesNotExist())
            .andExpect(jsonPath("$.accounts[0].credential").doesNotExist()));
  }

  private MockHttpServletRequestBuilder confirmation(String token, ConfirmSession input) {
    return internal(post(BASE + "/confirm"), token)
        .contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsString(input));
  }

  private MockHttpServletRequestBuilder switchAccount(
      String token, String activeId, long revision, String targetId) {
    return scoped(put(BASE + "/active-account"), token, activeId, revision)
        .contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsString(Map.of("accountId", targetId)));
  }

  private static MockHttpServletRequestBuilder scoped(
      MockHttpServletRequestBuilder request, String token, String id, long revision) {
    if (id != null) {
      request.header(SessionHeaders.ACCOUNT, id);
    }
    return internal(request, token).header(SessionHeaders.REVISION, Long.toString(revision));
  }

  private static MockHttpServletRequestBuilder internal(
      MockHttpServletRequestBuilder request, String token) {
    if (token != null) {
      request.header(SessionHeaders.TOKEN, token);
    }
    return request
        .header(HttpHeaders.AUTHORIZATION, "Bearer a02-internal-test-token")
        .header("X-Request-Id", "a02-test-request");
  }

  private SessionView read(ResultActions result) throws Exception {
    return json.readValue(
        result.andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray(),
        SessionView.class);
  }

  private static void error(ResultActions result, int statusCode, String code) throws Exception {
    result
        .andExpect(status().is(statusCode))
        .andExpect(jsonPath("$.code").value(code))
        .andExpect(header().string("X-Request-Id", "a02-test-request"))
        .andExpect(jsonPath("$.requestId").value("a02-test-request"));
  }

  private static ConfirmSession input(
      UUID attempt, String provider, String user, String nickname, String credential) {
    return new ConfirmSession(attempt, provider, user, nickname, null, false, credential);
  }
}
