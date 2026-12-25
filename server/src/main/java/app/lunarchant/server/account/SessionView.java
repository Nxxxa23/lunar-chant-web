package app.lunarchant.server.account;

import java.util.List;

public record SessionView(
    SiteUser user,
    AccountSummary activeAccount,
    List<AccountSummary> accounts,
    long revision,
    long bindingRevision) {
  static final SessionView VISITOR = new SessionView(null, null, List.of(), 0, 0);

  public SessionView {
    accounts = List.copyOf(accounts);
  }

  public record SiteUser(String id, String username) {}
}
