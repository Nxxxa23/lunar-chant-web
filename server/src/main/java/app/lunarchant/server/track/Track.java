package app.lunarchant.server.track;

import app.lunarchant.server.internal.ApiFailure;
import edu.umd.cs.findbugs.annotations.SuppressFBWarnings;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

@SuppressFBWarnings(
    value = "EI_EXPOSE_REP",
    justification =
        "The constructor makes immutable copies of both collections and validates provider values as scalars.")
public record Track(
    @NotNull String id,
    @NotNull String provider,
    @NotNull String providerTrackKey,
    @NotNull @Size(max = 510) String title,
    @NotNull List<@NotNull String> artists,
    @Size(max = 510) String album,
    @Size(max = 2048) String coverUrl,
    @PositiveOrZero @Max(9007199254740991L) Long durationMs,
    @NotNull Map<String, Object> providerData) {

  private static final Pattern ID = Pattern.compile("(netease|kugou|qq):([A-Za-z0-9_-]{1,1020})");
  private static final Pattern NETEASE_KEY = Pattern.compile("[0-9]+");
  private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();

  public Track {
    if (artists != null) {
      artists = List.copyOf(artists);
    }
    if (providerData != null) {
      if (providerData.values().stream().anyMatch(value -> !isProviderField(value))) {
        throw ApiFailure.invalidRequest();
      }
      providerData = Collections.unmodifiableMap(new LinkedHashMap<>(providerData));
    }
  }

  public void requireId(String expectedId) {
    if (!expectedId.equals(id)) {
      throw ApiFailure.invalidRequest();
    }
    requireCanonicalId(id);
    if (!id.equals(encode(provider, providerTrackKey))) {
      throw ApiFailure.invalidRequest();
    }
  }

  public static void requireCanonicalId(String id) {
    var match = ID.matcher(id);
    if (!match.matches()) {
      throw ApiFailure.invalidRequest();
    }
    String provider = match.group(1);
    String key;
    try {
      byte[] bytes = Base64.getUrlDecoder().decode(match.group(2));
      key = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
    } catch (IllegalArgumentException | CharacterCodingException failure) {
      throw ApiFailure.invalidRequest();
    }
    if (key.isEmpty()
        || key.length() > 255
        || !key.equals(key.strip())
        || (provider.equals("kugou") && !key.equals(key.toLowerCase(Locale.ROOT)))
        || (provider.equals("netease") && !NETEASE_KEY.matcher(key).matches())
        || !id.equals(encode(provider, key))) {
      throw ApiFailure.invalidRequest();
    }
  }

  private static String encode(String provider, String key) {
    return provider + ":" + ENCODER.encodeToString(key.getBytes(StandardCharsets.UTF_8));
  }

  private static boolean isProviderField(Object value) {
    return value == null
        || value instanceof String
        || value instanceof Boolean
        || (value instanceof Number number && Double.isFinite(number.doubleValue()));
  }
}
