package app.lunarchant.server.account;

public record AccountSummary(
    String id,
    String provider,
    String providerUserId,
    String nickname,
    String avatarUrl,
    boolean vip,
    String authorizationStatus,
    String credentialVersion) {}
