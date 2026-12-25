package app.lunarchant.server.account;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/v1/auth")
class SiteAuthenticationController {
  private static final String NEW_TOKEN = "X-New-Session-Token";
  private final SiteAuthentication authentication;

  SiteAuthenticationController(SiteAuthentication authentication) {
    this.authentication = authentication;
  }

  @PostMapping("/register")
  @ResponseStatus(HttpStatus.CREATED)
  SessionView register(
      @RequestHeader HttpHeaders headers, @RequestBody SiteAuthentication.Credentials input) {
    return authenticate(true, headers, input);
  }

  @PostMapping("/login")
  SessionView login(
      @RequestHeader HttpHeaders headers, @RequestBody SiteAuthentication.Credentials input) {
    return authenticate(false, headers, input);
  }

  private SessionView authenticate(
      boolean register, HttpHeaders headers, SiteAuthentication.Credentials input) {
    return authentication.authenticate(
        register, headers.getFirst(SessionHeaders.TOKEN), headers.getFirst(NEW_TOKEN), input);
  }
}
