package app.lunarchant.server.account;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

record ConfirmSession(
    @NotNull UUID attemptId,
    @NotBlank @Pattern(regexp = "netease|kugou|qq") String provider,
    @NotBlank @Size(max = 255) String providerUserId,
    @NotNull @Size(max = 255) String nickname,
    @Size(max = 2048) String avatarUrl,
    @NotNull Boolean vip,
    @NotBlank String credential,
    String targetAccountId,
    @NotNull Long expectedBindingRevision,
    @NotNull Instant attemptExpiresAt) {

  @Override
  public String toString() {
    return "ConfirmSession[attemptId=" + attemptId + ", provider=" + provider + "]";
  }
}
