package app.lunarchant.server.internal;

import org.springframework.http.HttpStatus;

public class ApiFailure extends RuntimeException {

  private final HttpStatus status;
  private final String code;

  private ApiFailure(HttpStatus status, String code, String message) {
    super(message);
    this.status = status;
    this.code = code;
  }

  public static ApiFailure invalidRequest() {
    return new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Invalid request.");
  }

  public static ApiFailure sessionExpired() {
    return new ApiFailure(HttpStatus.UNAUTHORIZED, "SESSION_EXPIRED", "Session expired.");
  }

  public static ApiFailure accessDenied() {
    return new ApiFailure(HttpStatus.FORBIDDEN, "ACCOUNT_ACCESS_DENIED", "Access denied.");
  }

  public static ApiFailure notFound() {
    return new ApiFailure(HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND", "Resource not found.");
  }

  public static ApiFailure accountChanged() {
    return new ApiFailure(
        HttpStatus.CONFLICT, "ACCOUNT_CHANGED", "The active account or session revision changed.");
  }

  public static ApiFailure stateVersionConflict() {
    return new ApiFailure(
        HttpStatus.CONFLICT, "STATE_VERSION_CONFLICT", "The saved version changed.");
  }

  public static ApiFailure assetTooLarge() {
    return new ApiFailure(
        HttpStatus.CONTENT_TOO_LARGE, "INVALID_REQUEST", "The image is too large.");
  }

  HttpStatus status() {
    return status;
  }

  String code() {
    return code;
  }
}
