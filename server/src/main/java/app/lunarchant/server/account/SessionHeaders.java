package app.lunarchant.server.account;

import org.springframework.http.HttpHeaders;

public record SessionHeaders(String token, String accountId, String revision) {

  public static final String TOKEN = "X-Session-Token";
  public static final String ACCOUNT = "X-Account-Id";
  public static final String REVISION = "X-Session-Revision";

  public static SessionHeaders from(HttpHeaders headers) {
    return new SessionHeaders(
        headers.getFirst(TOKEN), headers.getFirst(ACCOUNT), headers.getFirst(REVISION));
  }

  @Override
  public String toString() {
    return "SessionHeaders[accountId=" + accountId + ", revision=" + revision + "]";
  }
}
