package app.lunarchant.server;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;

/** Runs the actual migration files with SQL Server-specific spelling adapted to H2. */
public final class SqlServerTestSchema {

  private SqlServerTestSchema() {}

  public static void migrate(DataSource dataSource, String... migrations)
      throws IOException, SQLException {
    new JdbcTemplate(dataSource).execute("CREATE SCHEMA lunarchant");
    try (Connection connection = dataSource.getConnection()) {
      // H2 cannot replace system-named keys using sys.foreign_keys. Create the site
      // user first, then apply the ownership references while creating the other tables.
      var ordered = new java.util.ArrayList<>(java.util.List.of(migrations));
      String users = "V6__site_users_and_platform_bindings.sql";
      if (ordered.remove(users)) ordered.add(2, users);
      for (String migration : ordered) {
        String sql =
            new ClassPathResource("db/migration/" + migration)
                .getContentAsString(StandardCharsets.UTF_8)
                .replace(" COLLATE Latin1_General_100_BIN2", "")
                .replace(" UNIQUE NONCLUSTERED", " UNIQUE")
                .replaceAll("CONSTRAINT DF_\\w+ DEFAULT", "DEFAULT")
                .replaceAll("\\s+INCLUDE \\([^)]*\\)", "")
                .replace("SYSUTCDATETIME()", "CURRENT_TIMESTAMP")
                .replace("DATALENGTH(", "OCTET_LENGTH(")
                .replaceAll("(?m)^GO\\s*$", "");
        if (migration.matches("V[345]_.*"))
          sql =
              sql.replace("REFERENCES lunarchant.music_account", "REFERENCES lunarchant.site_user");
        if (migration.startsWith("V7_")) {
          sql =
              sql.substring(sql.indexOf("ALTER TABLE lunarchant.site_user ADD storage_key"))
                  .replace("NEWID()", "RANDOM_UUID()")
                  .replace(
                      "CREATE UNIQUE INDEX UX_binding_user_provider ON lunarchant.platform_binding (site_user_id, provider)\n    WHERE authorization_status <> 'UNBOUND';",
                      "");
        }
        ScriptUtils.executeSqlScript(
            connection, new ByteArrayResource(sql.getBytes(StandardCharsets.UTF_8)));
      }
    }
  }
}
