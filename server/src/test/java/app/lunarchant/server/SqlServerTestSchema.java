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
      for (String migration : migrations) {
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
        ScriptUtils.executeSqlScript(
            connection, new ByteArrayResource(sql.getBytes(StandardCharsets.UTF_8)));
      }
    }
  }
}
