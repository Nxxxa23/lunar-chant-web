package app.lunarchant.server.profile;

import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.internal.ApiFailure;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/internal/v1/me/search-history")
class SearchHistoryController {
  private final SearchHistoryService service;

  SearchHistoryController(SearchHistoryService service) {
    this.service = service;
  }

  @GetMapping
  History list(@RequestHeader HttpHeaders headers) {
    return new History(service.list(SessionHeaders.from(headers)));
  }

  @PostMapping
  History recordQuery(@RequestHeader HttpHeaders headers, @RequestBody JsonNode input) {
    if (!input.path("q").isString()) throw ApiFailure.invalidRequest();
    return new History(
        service.recordQuery(SessionHeaders.from(headers), input.path("q").asString()));
  }

  @DeleteMapping
  History remove(@RequestHeader HttpHeaders headers, @RequestParam(required = false) String q) {
    return new History(service.remove(SessionHeaders.from(headers), q));
  }

  record History(List<String> items) {}
}
