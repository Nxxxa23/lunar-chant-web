package app.lunarchant.server.internal;

import app.lunarchant.server.ServiceProperties;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Enumeration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.WebSecurityCustomizer;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
class InternalSecurityConfiguration {

  private static final String BEARER_PREFIX = "Bearer ";

  @Bean
  SecurityFilterChain internalSecurity(
      HttpSecurity http, ServiceProperties properties, JsonMapper mapper) {
    byte[] expectedToken = properties.internalToken().getBytes(StandardCharsets.UTF_8);
    return http.csrf(AbstractHttpConfigurer::disable)
        .logout(AbstractHttpConfigurer::disable)
        .requestCache(AbstractHttpConfigurer::disable)
        .sessionManagement(
            session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .authorizeHttpRequests(
            access ->
                access
                    .dispatcherTypeMatchers(DispatcherType.ERROR)
                    .permitAll()
                    .requestMatchers("/internal/v1", "/internal/v1/**")
                    .access(
                        (authentication, context) ->
                            new AuthorizationDecision(
                                hasToken(context.getRequest(), expectedToken)))
                    .anyRequest()
                    .denyAll())
        .exceptionHandling(
            errors ->
                errors
                    .authenticationEntryPoint(
                        (request, response, failure) -> {
                          response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
                          writeError(request, response, HttpStatus.UNAUTHORIZED, mapper);
                        })
                    .accessDeniedHandler(
                        (request, response, failure) ->
                            writeError(request, response, HttpStatus.FORBIDDEN, mapper)))
        .build();
  }

  @Bean
  WebSecurityCustomizer rejectedRequests(JsonMapper mapper) {
    return web ->
        web.requestRejectedHandler(
            (request, response, failure) ->
                writeError(request, response, HttpStatus.BAD_REQUEST, mapper));
  }

  private static boolean hasToken(HttpServletRequest request, byte[] expectedToken) {
    Enumeration<String> headers = request.getHeaders(HttpHeaders.AUTHORIZATION);
    if (!headers.hasMoreElements()) {
      return false;
    }
    String header = headers.nextElement();
    if (headers.hasMoreElements()
        || !header.regionMatches(true, 0, BEARER_PREFIX, 0, BEARER_PREFIX.length())) {
      return false;
    }
    byte[] suppliedToken =
        header.substring(BEARER_PREFIX.length()).stripLeading().getBytes(StandardCharsets.UTF_8);
    return MessageDigest.isEqual(expectedToken, suppliedToken);
  }

  private static void writeError(
      HttpServletRequest request,
      HttpServletResponse response,
      HttpStatus status,
      JsonMapper mapper)
      throws IOException {
    response.setStatus(status.value());
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    mapper.writeValue(response.getOutputStream(), ApiError.forStatus(status, request));
  }
}
