package app.lunarchant.server.account;

import java.util.List;

public record SessionView(
    AccountSummary activeAccount, List<AccountSummary> accounts, long revision) {

  static final SessionView VISITOR = new SessionView(null, List.of(), 0);

  public SessionView {
    accounts = List.copyOf(accounts);
  }
}
