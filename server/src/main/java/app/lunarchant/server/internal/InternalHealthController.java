package app.lunarchant.server.internal;

import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
class InternalHealthController {

  private final JdbcTemplate jdbc;

  InternalHealthController(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  @GetMapping("/internal/v1/health")
  Health health() {
    try {
      jdbc.queryForObject("SELECT 1", Integer.class);
      return new Health("UP");
    } catch (DataAccessException failure) {
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, null, failure);
    }
  }

  record Health(String status) {}
}
