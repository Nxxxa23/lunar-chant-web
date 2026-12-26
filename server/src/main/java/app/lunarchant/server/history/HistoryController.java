package app.lunarchant.server.history;

import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.history.HistoryModels.EventWrite;
import app.lunarchant.server.history.HistoryModels.Page;
import app.lunarchant.server.history.HistoryModels.SavedEvent;
import app.lunarchant.server.history.HistoryModels.Summary;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/v1/history")
class HistoryController {

  private final HistoryService history;

  HistoryController(HistoryService history) {
    this.history = history;
  }

  @GetMapping
  Page history(
      @RequestHeader HttpHeaders headers,
      @RequestParam(required = false) String cursor,
      @RequestParam(required = false) String limit) {
    return history.history(SessionHeaders.from(headers), cursor, limit);
  }

  @GetMapping("/summary")
  Summary summary(
      @RequestHeader HttpHeaders headers,
      @RequestParam String tz,
      @RequestParam(required = false) String provider) {
    return history.summary(
        SessionHeaders.from(headers), tz, provider == null ? "netease" : provider);
  }

  @PutMapping("/events/{eventId}")
  SavedEvent write(
      @RequestHeader HttpHeaders headers,
      @PathVariable String eventId,
      @Valid @RequestBody EventWrite input) {
    return history.write(SessionHeaders.from(headers), eventId, input);
  }
}
