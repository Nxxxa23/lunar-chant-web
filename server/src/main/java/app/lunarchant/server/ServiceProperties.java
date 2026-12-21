package app.lunarchant.server;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("app")
public record ServiceProperties(
    @NotBlank String internalToken,
    @NotBlank String credentialKey,
    @Positive int credentialKeyVersion) {}
