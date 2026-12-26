package app.lunarchant.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.server.PathContainer;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

@SpringBootTest
@TestPropertySource("/application-embedded-tests.properties")
@AutoConfigureMockMvc
class LunarchantServerApplicationTests {

  private static final String HEALTH = "/internal/v1/health";
  private static final String REQUEST_ID = "X-Request-Id";
  private static final String TOKEN = "Bearer a01-test-token";

  @Autowired private MockMvc mvc;

  @MockitoSpyBean private JdbcTemplate jdbc;

  @Autowired private RequestMappingHandlerMapping requestMappingHandlerMapping;

  @Test
  void mapsEveryInternalOperationFromTheArchitectureContract() {
    var expected =
        Set.of(
            "GET /health",
            "POST /session/confirm",
            "GET /session",
            "DELETE /session",
            "POST /session/credential/expire",
            "DELETE /session/accounts/1",
            "GET /session/credential",
            "GET /playlists",
            "GET /playlists/1",
            "POST /playlists",
            "POST /playlists/import",
            "PATCH /playlists/1",
            "DELETE /playlists/1",
            "POST /playlists/1/members",
            "DELETE /playlists/1/members/2",
            "GET /favorites",
            "PUT /favorites/netease:MTIz",
            "GET /history",
            "GET /history/summary",
            "PUT /history/events/9dd69550-c900-434d-978a-160873fab148",
            "GET /me/search-history",
            "POST /me/search-history",
            "DELETE /me/search-history",
            "GET /me/profile",
            "PATCH /me/profile",
            "GET /me/settings",
            "PUT /me/settings",
            "POST /me/assets/avatar",
            "POST /me/assets/background",
            "GET /me/assets/9dd69550-c900-434d-978a-160873fab148",
            "GET /me/library");
    var mappings = requestMappingHandlerMapping.getHandlerMethods().keySet();
    for (String operation : expected) {
      String[] parts = operation.split(" ", 2);
      var method = RequestMethod.valueOf(parts[0]);
      var path = PathContainer.parsePath("/internal/v1" + parts[1]);
      assertThat(mappings)
          .as(operation)
          .anyMatch(
              mapping ->
                  mapping.getMethodsCondition().getMethods().contains(method)
                      && mapping.getPathPatternsCondition() != null
                      && mapping.getPathPatternsCondition().getPatterns().stream()
                          .anyMatch(pattern -> pattern.matches(path)));
    }
  }

  @Test
  void healthQueriesTheDatabaseAndPreservesRequestId() throws Exception {
    mvc.perform(
            get(HEALTH).header(HttpHeaders.AUTHORIZATION, TOKEN).header(REQUEST_ID, "next-A01-1"))
        .andExpect(status().isOk())
        .andExpect(header().string(REQUEST_ID, "next-A01-1"))
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "private, no-store"))
        .andExpect(
            content()
                .json(
                    """
            {"status":"UP"}
            """));
  }

  @Test
  void missingWrongAndDuplicateAuthorizationAreRejectedBeforeDatabaseAccess() throws Exception {
    doThrow(new CannotGetJdbcConnectionException("database unavailable"))
        .when(jdbc)
        .queryForObject("SELECT 1", Integer.class);
    mvc.perform(get(HEALTH))
        .andExpect(status().isUnauthorized())
        .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer"))
        .andExpect(jsonPath("$.code").value("INTERNAL_UNAUTHORIZED"));
    assertError(
        mvc.perform(
            get(HEALTH)
                .header(HttpHeaders.AUTHORIZATION, "Bearer invalid")
                .header(REQUEST_ID, "next-A01-2")),
        401,
        "INTERNAL_UNAUTHORIZED",
        "Internal service authentication required.",
        "next-A01-2");
    mvc.perform(get(HEALTH).header(HttpHeaders.AUTHORIZATION, TOKEN, "Bearer extra"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void databaseFailureReturnsAServiceErrorWithoutConnectionDetails() throws Exception {
    doThrow(new CannotGetJdbcConnectionException("private database details"))
        .when(jdbc)
        .queryForObject("SELECT 1", Integer.class);
    assertError(
        mvc.perform(
            get(HEALTH).header(HttpHeaders.AUTHORIZATION, TOKEN).header(REQUEST_ID, "next-A01-3")),
        503,
        "SERVICE_UNAVAILABLE",
        "Service unavailable.",
        "next-A01-3");
  }

  @Test
  void mvcErrorsReturnJsonAndKeepTheRequestId() throws Exception {
    assertError(
        mvc.perform(
            get("/internal/v1/missing")
                .accept(MediaType.TEXT_HTML)
                .header(HttpHeaders.AUTHORIZATION, TOKEN)
                .header(REQUEST_ID, "next-A01-4")),
        404,
        "RESOURCE_NOT_FOUND",
        "Resource not found.",
        "next-A01-4");
    assertError(
        mvc.perform(
            post(HEALTH).header(HttpHeaders.AUTHORIZATION, TOKEN).header(REQUEST_ID, "next-A01-5")),
        405,
        "INVALID_REQUEST",
        "Invalid request.",
        "next-A01-5");
  }

  @Test
  void generatesARequestIdForInvalidInputAndDeniesNonInternalRoutes() throws Exception {
    ResultActions result =
        mvc.perform(
            get("/actuator/health")
                .header(HttpHeaders.AUTHORIZATION, TOKEN)
                .header(REQUEST_ID, "invalid request id"));
    String requestId = result.andReturn().getResponse().getHeader(REQUEST_ID);
    UUID.fromString(requestId);
    assertError(
        result,
        401,
        "INTERNAL_UNAUTHORIZED",
        "Internal service authentication required.",
        requestId);
  }

  private static void assertError(
      ResultActions result, int statusCode, String code, String message, String requestId)
      throws Exception {
    result
        .andExpect(status().is(statusCode))
        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
        .andExpect(header().string(REQUEST_ID, requestId))
        .andExpect(
            content()
                .json(
                    """
            {"code":"%s","message":"%s","requestId":"%s"}
            """
                        .formatted(code, message, requestId),
                    org.springframework.test.json.JsonCompareMode.STRICT));
  }
}
