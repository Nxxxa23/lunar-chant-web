package app.lunarchant.server.history;

import app.lunarchant.server.internal.ApiFailure;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.Base64;
import java.util.UUID;
import java.util.regex.Pattern;

record HistoryCursor(LocalDateTime playedAt, UUID eventId) {

  private static final Pattern TIMESTAMP =
      Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\\.[0-9]{1,3})?Z");
  private static final Pattern UUID_TEXT =
      Pattern.compile("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}");
  private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9_-]{1,82}");

  static LocalDateTime parsePlayedAt(String value) {
    if (!TIMESTAMP.matcher(value).matches() || value.startsWith("0000")) {
      throw ApiFailure.invalidRequest();
    }
    try {
      return LocalDateTime.parse(value.substring(0, value.length() - 1));
    } catch (DateTimeParseException failure) {
      throw ApiFailure.invalidRequest();
    }
  }

  static UUID parseEventId(String value) {
    if (!UUID_TEXT.matcher(value).matches()) {
      throw ApiFailure.invalidRequest();
    }
    return UUID.fromString(value);
  }

  static HistoryCursor parse(String value) {
    if (!TOKEN.matcher(value).matches()) {
      throw ApiFailure.invalidRequest();
    }
    String decoded;
    try {
      decoded = new String(Base64.getUrlDecoder().decode(value), StandardCharsets.US_ASCII);
    } catch (IllegalArgumentException failure) {
      throw ApiFailure.invalidRequest();
    }
    String[] parts = decoded.split("/", -1);
    if (parts.length != 2) {
      throw ApiFailure.invalidRequest();
    }
    HistoryCursor cursor = new HistoryCursor(parsePlayedAt(parts[0]), parseEventId(parts[1]));
    if (!value.equals(cursor.encode())) {
      throw ApiFailure.invalidRequest();
    }
    return cursor;
  }

  String encode() {
    String text = playedAt.toInstant(ZoneOffset.UTC) + "/" + eventId;
    return Base64.getUrlEncoder()
        .withoutPadding()
        .encodeToString(text.getBytes(StandardCharsets.US_ASCII));
  }
}
