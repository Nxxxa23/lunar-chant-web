package app.lunarchant.server.account;

import app.lunarchant.server.account.AccountSessionService.ActiveCredential;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/v1/session")
class AccountSessionController {

  private final AccountSessionService sessions;

  AccountSessionController(AccountSessionService sessions) {
    this.sessions = sessions;
  }

  @PostMapping("/confirm")
  SessionView confirm(
      @RequestHeader HttpHeaders headers, @Valid @RequestBody ConfirmSession input) {
    return sessions.confirm(SessionHeaders.from(headers), input);
  }

  @GetMapping
  SessionView session(@RequestHeader HttpHeaders headers) {
    return sessions.session(headers.getFirst(SessionHeaders.TOKEN));
  }

  @PutMapping("/active-account")
  SessionView switchAccount(
      @RequestHeader HttpHeaders headers, @Valid @RequestBody SwitchAccount input) {
    return sessions.switchAccount(SessionHeaders.from(headers), input.accountId());
  }

  @DeleteMapping("/accounts/{id}")
  SessionView removeAccount(@RequestHeader HttpHeaders headers, @PathVariable String id) {
    return sessions.removeAccount(SessionHeaders.from(headers), id);
  }

  @DeleteMapping
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void logout(@RequestHeader HttpHeaders headers) {
    sessions.logout(SessionHeaders.from(headers));
  }

  @GetMapping("/active-credential")
  ActiveCredential activeCredential(@RequestHeader HttpHeaders headers) {
    return sessions.activeCredential(SessionHeaders.from(headers));
  }

  @PostMapping("/active-credential/expire")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void expireCredential(
      @RequestHeader HttpHeaders headers, @Valid @RequestBody ExpireCredential input) {
    sessions.expireCredential(SessionHeaders.from(headers), input.credentialVersion());
  }

  record ExpireCredential(@NotBlank String credentialVersion) {}

  record SwitchAccount(@NotBlank String accountId) {}
}
