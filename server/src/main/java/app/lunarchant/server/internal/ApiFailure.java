package app.lunarchant.server.internal;

import org.springframework.http.HttpStatus;

public class ApiFailure extends RuntimeException {

  private final HttpStatus status;
  private final String code;
  private final Integer retryAfter;

  private ApiFailure(HttpStatus status, String code, String message) {
    this(status, code, message, null);
  }

  private ApiFailure(HttpStatus status, String code, String message, Integer retryAfter) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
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

  public static ApiFailure invalidCredentials() {
    return new ApiFailure(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "用户名或密码错误");
  }

  public static ApiFailure alreadySignedIn() {
    return conflict("ALREADY_SIGNED_IN", "当前浏览器已登录");
  }

  public static ApiFailure usernameTaken() {
    return conflict("USERNAME_TAKEN", "该用户名已使用");
  }

  public static ApiFailure platformAccountRequired() {
    return conflict("PLATFORM_ACCOUNT_REQUIRED", "请先绑定或选择音乐账号");
  }

  public static ApiFailure platformAccountOwned() {
    return conflict("PLATFORM_ACCOUNT_OWNED", "该音乐账号已归属其他LunarChant账号");
  }

  public static ApiFailure platformAccountMismatch() {
    return conflict("PLATFORM_ACCOUNT_MISMATCH", "授权返回的音乐账号与所选账号不同");
  }

  public static ApiFailure platformAccountLimit() {
    return conflict("PLATFORM_ACCOUNT_LIMIT", "已绑定8个音乐账号，请先解绑一个");
  }

  public static ApiFailure platformReauthRequired() {
    return conflict("PLATFORM_REAUTH_REQUIRED", "音乐账号需要重新授权");
  }

  public static ApiFailure requestLimited(int retryAfter) {
    return new ApiFailure(
        HttpStatus.TOO_MANY_REQUESTS, "REQUEST_LIMITED", "请求过于频繁，请稍后重试", retryAfter);
  }

  private static ApiFailure conflict(String code, String message) {
    return new ApiFailure(HttpStatus.CONFLICT, code, message);
  }

  Integer retryAfter() {
    return retryAfter;
  }

  HttpStatus status() {
    return status;
  }

  String code() {
    return code;
  }
}
