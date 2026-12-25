package app.lunarchant.server;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import app.lunarchant.server.account.SessionView;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;

public record AccountTestClient(MockMvc mvc, JsonMapper json, String authorization) {
  public static final String PASSWORD = " test password 🌓 ";
  private static final String BASE = "/internal/v1";

  public static String newToken() {
    return UUID.randomUUID() + "-test12";
  }

  public ResultActions authenticate(String mode, String token, String username, String password)
      throws Exception {
    return mvc.perform(
        body(post(BASE + "/auth/" + mode), Map.of("username", username, "password", password))
            .header(HttpHeaders.AUTHORIZATION, authorization)
            .header("X-New-Session-Token", token));
  }

  public SessionView register(String token, String username) throws Exception {
    return read(authenticate("register", token, username, PASSWORD), 201);
  }

  public SessionView login(String token, String username) throws Exception {
    return read(authenticate("login", token, username, PASSWORD), 200);
  }

  public SessionView session(String token) throws Exception {
    return read(mvc.perform(headers(get(BASE + "/session"), token, null)), 200);
  }

  public SessionView fixture(String token, String provider, String platformId, UUID attempt)
      throws Exception {
    SessionView current = session(token);
    if (current.user() == null) {
      String username =
          "fx_"
              + UUID.nameUUIDFromBytes(
                      (provider + ":" + platformId).getBytes(StandardCharsets.UTF_8))
                  .toString()
                  .replace("-", "")
                  .substring(0, 28);
      var register = authenticate("register", token, username, PASSWORD).andReturn().getResponse();
      current =
          register.getStatus() == 409
              ? login(token, username)
              : json.readValue(register.getContentAsByteArray(), SessionView.class);
    }
    var attached =
        current.accounts().stream()
            .filter(
                account ->
                    account.provider().equals(provider)
                        && account.providerUserId().equals(platformId))
            .findFirst();
    if (attached.isEmpty()) {
      current = read(confirm(token, current, attempt, provider, platformId, null), 200);
      attached =
          current.accounts().stream()
              .filter(
                  account ->
                      account.provider().equals(provider)
                          && account.providerUserId().equals(platformId))
              .findFirst();
    }
    return attached.orElseThrow().equals(current.activeAccount())
        ? current
        : read(
            mvc.perform(
                headers(
                    body(
                        put(BASE + "/session/active-account"),
                        Map.of("accountId", attached.orElseThrow().id())),
                    token,
                    current)),
            200);
  }

  public ResultActions confirm(
      String token,
      SessionView session,
      UUID attempt,
      String provider,
      String platformId,
      String target)
      throws Exception {
    Map<String, Object> fields =
        new LinkedHashMap<>(
            Map.of(
                "attemptId",
                attempt,
                "provider",
                provider,
                "providerUserId",
                platformId,
                "nickname",
                "平台昵称",
                "vip",
                false,
                "credential",
                "fixture=platform-cookie",
                "expectedBindingRevision",
                session.bindingRevision(),
                "attemptExpiresAt",
                Instant.now().plusSeconds(120).toString()));
    if (target != null) fields.put("targetAccountId", target);
    return mvc.perform(headers(body(post(BASE + "/session/confirm"), fields), token, session));
  }

  public MockHttpServletRequestBuilder headers(
      MockHttpServletRequestBuilder request, String token, SessionView session) {
    request.header(HttpHeaders.AUTHORIZATION, authorization);
    if (token != null) request.header("X-Session-Token", token);
    if (session != null && session.activeAccount() != null)
      request.header("X-Account-Id", session.activeAccount().id());
    if (session != null) request.header("X-Session-Revision", session.revision());
    return request;
  }

  public SessionView read(ResultActions result, int expected) throws Exception {
    return json.readValue(
        result.andExpect(status().is(expected)).andReturn().getResponse().getContentAsByteArray(),
        SessionView.class);
  }

  public MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request, Object content) {
    return request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(content));
  }
}
