package app.lunarchant.server.internal;

import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

@RestControllerAdvice
class InternalExceptionHandler extends ResponseEntityExceptionHandler {

  private static final Logger LOG = LoggerFactory.getLogger(InternalExceptionHandler.class);

  @ExceptionHandler(ApiFailure.class)
  ResponseEntity<ApiError> apiFailure(ApiFailure failure, HttpServletRequest request) {
    var response = ResponseEntity.status(failure.status()).contentType(MediaType.APPLICATION_JSON);
    if (failure.retryAfter() != null)
      response.header(HttpHeaders.RETRY_AFTER, failure.retryAfter().toString());
    return response.body(
        new ApiError(failure.code(), failure.getMessage(), RequestIdFilter.requestId(request)));
  }

  @ExceptionHandler(OptimisticLockingFailureException.class)
  ResponseEntity<ApiError> sessionUpdateConflict(HttpServletRequest request) {
    return apiFailure(ApiFailure.accountChanged(), request);
  }

  @ExceptionHandler(Exception.class)
  ResponseEntity<ApiError> unexpected(Exception failure, HttpServletRequest request) {
    LOG.error(
        "Internal request {} failed ({})",
        RequestIdFilter.requestId(request),
        failure.getClass().getName());
    HttpStatus status = HttpStatus.INTERNAL_SERVER_ERROR;
    return ResponseEntity.status(status)
        .contentType(MediaType.APPLICATION_JSON)
        .body(ApiError.forStatus(status, request));
  }

  @Override
  protected ResponseEntity<Object> createResponseEntity(
      Object body, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
    HttpHeaders responseHeaders = new HttpHeaders();
    responseHeaders.putAll(headers);
    responseHeaders.setContentType(MediaType.APPLICATION_JSON);
    HttpServletRequest servletRequest = ((ServletWebRequest) request).getRequest();
    return new ResponseEntity<>(
        ApiError.forStatus(status, servletRequest), responseHeaders, status);
  }
}
