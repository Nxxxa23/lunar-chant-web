package app.lunarchant.server;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("app")
public record ServiceProperties(
    @NotBlank String internalToken,
    @NotBlank String credentialKey,
    @Positive int credentialKeyVersion,
    Duration sessionTtl,
    @Positive int assetMaxBytes) {

  public ServiceProperties {
    if (sessionTtl == null || sessionTtl.isNegative() || sessionTtl.isZero()) {
      throw new IllegalArgumentException("The session lifetime must be positive.");
    }
  }

  @Override
  public String toString() {
    return "ServiceProperties[credentialKeyVersion="
        + credentialKeyVersion
        + ", sessionTtl="
        + sessionTtl
        + "]";
  }
}
