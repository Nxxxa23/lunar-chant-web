package app.lunarchant.server.internal;

import edu.umd.cs.findbugs.annotations.SuppressFBWarnings;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
class RequestIdFilter extends OncePerRequestFilter {

  private static final String HEADER = "X-Request-Id";
  private static final String ATTRIBUTE = RequestIdFilter.class.getName() + ".requestId";
  private static final Pattern VALID_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,127}");

  static String requestId(HttpServletRequest request) {
    return (String) request.getAttribute(ATTRIBUTE);
  }

  @Override
  protected boolean shouldNotFilterErrorDispatch() {
    return false;
  }

  @Override
  @SuppressFBWarnings(
      value = "HRS_REQUEST_PARAMETER_TO_HTTP_HEADER",
      justification =
          "Only validated ASCII request IDs and generated UUIDs are used in the header.")
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws IOException, ServletException {
    String requestId = requestId(request);
    if (requestId == null) {
      String incoming = request.getHeader(HEADER);
      requestId =
          incoming != null && VALID_ID.matcher(incoming).matches()
              ? incoming
              : UUID.randomUUID().toString();
      request.setAttribute(ATTRIBUTE, requestId);
    }
    response.setHeader(HEADER, requestId);
    response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
    chain.doFilter(request, response);
  }
}
