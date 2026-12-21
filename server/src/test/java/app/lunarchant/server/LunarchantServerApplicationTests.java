package app.lunarchant.server;

import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a01",
      "app.internal-token=a01-test-token",
      "app.credential-key=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
      "app.credential-key-version=1"
    })
@AutoConfigureMockMvc
class LunarchantServerApplicationTests {

  private static final String HEALTH = "/internal/v1/health";
  private static final String REQUEST_ID = "X-Request-Id";
  private static final String TOKEN = "Bearer a01-test-token";

  @Autowired private MockMvc mvc;

  @MockitoSpyBean private JdbcTemplate jdbc;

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
