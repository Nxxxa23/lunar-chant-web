package app.lunarchant.server.internal;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatusCode;

public record ApiError(String code, String message, String requestId) {

  static ApiError forStatus(HttpStatusCode status, HttpServletRequest request) {
    String requestId = RequestIdFilter.requestId(request);
    return switch (status.value()) {
      case 401 ->
          new ApiError(
              "INTERNAL_UNAUTHORIZED", "Internal service authentication required.", requestId);
      case 403 -> new ApiError("ACCOUNT_ACCESS_DENIED", "Access denied.", requestId);
      case 404 -> new ApiError("RESOURCE_NOT_FOUND", "Resource not found.", requestId);
      case 503 -> new ApiError("SERVICE_UNAVAILABLE", "Service unavailable.", requestId);
      default ->
          status.is4xxClientError()
              ? new ApiError("INVALID_REQUEST", "Invalid request.", requestId)
              : new ApiError("INTERNAL_ERROR", "Internal service error.", requestId);
    };
  }
}
