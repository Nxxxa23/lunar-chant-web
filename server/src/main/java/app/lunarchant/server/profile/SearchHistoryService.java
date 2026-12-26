package app.lunarchant.server.profile;

import app.lunarchant.server.account.AccountSessionGuard;
import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.internal.ApiFailure;
import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class SearchHistoryService {
  private static final Pattern EDGES = Pattern.compile("^[\\p{Z}\\s\\uFEFF]+|[\\p{Z}\\s\\uFEFF]+$");
  private final JdbcTemplate jdbc;
  private final AccountSessionGuard guard;

  SearchHistoryService(JdbcTemplate jdbc, AccountSessionGuard guard) {
    this.jdbc = jdbc;
    this.guard = guard;
  }

  List<String> list(SessionHeaders headers) {
    long user = guard.requireSiteAccount(headers).accountId();
    var result = keywords(user);
    guard.requireSiteAccount(headers);
    return result;
  }

  @Transactional
  public List<String> recordQuery(SessionHeaders headers, String query) {
    String keyword = trim(query);
    long user = lockUser(headers);
    delete(user, keyword);
    jdbc.update(
        """
     INSERT INTO lunarchant.search_history(site_user_id,keyword,keyword_key,sort_order)
     SELECT id,?,?,search_revision FROM lunarchant.site_user WHERE id=?
   """,
        keyword,
        key(keyword),
        user);
    jdbc.update(
        """
     DELETE FROM lunarchant.search_history WHERE site_user_id=? AND sort_order NOT IN (
       SELECT TOP 30 sort_order FROM lunarchant.search_history WHERE site_user_id=? ORDER BY sort_order DESC
     )
   """,
        user,
        user);
    return keywords(user);
  }

  @Transactional
  public List<String> remove(SessionHeaders headers, String q) {
    long user = lockUser(headers);
    if (q == null) jdbc.update("DELETE FROM lunarchant.search_history WHERE site_user_id=?", user);
    else delete(user, trim(q));
    return keywords(user);
  }

  private long lockUser(SessionHeaders headers) {
    long user = guard.lockSiteAccountForWrite(headers).accountId();
    // Serialize writers and break ties when two browsers search within one millisecond.
    jdbc.update(
        "UPDATE lunarchant.site_user SET search_revision=search_revision+1 WHERE id=?", user);
    return user;
  }

  private List<String> keywords(long user) {
    return jdbc.queryForList(
        "SELECT keyword FROM lunarchant.search_history WHERE site_user_id=? ORDER BY sort_order DESC",
        String.class,
        user);
  }

  private void delete(long user, String keyword) {
    jdbc.update(
        "DELETE FROM lunarchant.search_history WHERE site_user_id=? AND keyword_key=?",
        user,
        key(keyword));
  }

  private static String trim(String q) {
    String keyword = EDGES.matcher(q).replaceAll("");
    if (keyword.isEmpty() || keyword.length() > 100) throw ApiFailure.invalidRequest();
    return keyword;
  }

  private static String key(String keyword) {
    return Normalizer.normalize(keyword, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
  }
}
