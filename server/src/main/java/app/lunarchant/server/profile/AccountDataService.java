package app.lunarchant.server.profile;

import app.lunarchant.server.ServiceProperties;
import app.lunarchant.server.account.AccountSessionGuard;
import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.internal.ApiFailure;
import app.lunarchant.server.profile.AccountDataRepository.Asset;
import app.lunarchant.server.profile.AccountDataRepository.ProfileRow;
import app.lunarchant.server.profile.AccountDataRepository.Snapshot;
import java.io.IOException;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.JsonNode;

@Service
class AccountDataService {

  private static final long MAX_VERSION = 9_007_199_254_740_991L;
  private static final Pattern ASSET_ID =
      Pattern.compile("[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}");
  private final AccountDataRepository repository;
  private final AccountSessionGuard guard;
  private final ServiceProperties properties;

  AccountDataService(
      AccountDataRepository repository, AccountSessionGuard guard, ServiceProperties properties) {
    this.repository = repository;
    this.guard = guard;
    this.properties = properties;
  }

  Snapshot settings(SessionHeaders headers) {
    long accountId = guard.requireSiteAccount(headers).accountId();
    Snapshot result = repository.settings(accountId);
    guard.requireSiteAccount(headers);
    return result;
  }

  @Transactional
  public Snapshot saveSettings(SessionHeaders headers, JsonNode input) {
    long accountId = guard.lockSiteAccountForWrite(headers).accountId();
    guard.lockAccountData(accountId, true);
    JsonNode version = input.path("version");
    JsonNode data = input.path("data");
    if (!version.isIntegralNumber()
        || !version.canConvertToLong()
        || version.asLong() < 0
        || version.asLong() >= MAX_VERSION
        || !data.isObject()) {
      throw ApiFailure.invalidRequest();
    }
    Snapshot current = repository.settings(accountId);
    if (current.version() != version.asLong()) {
      throw ApiFailure.stateVersionConflict();
    }
    validateBackground(accountId, data.path("appearance").path("background"));
    validateBackground(accountId, data.path("player").path("background"));
    Snapshot saved = new Snapshot(version.asLong() + 1, data);
    repository.saveSettings(accountId, saved);
    if (current.data() != null) {
      var remaining = backgroundIds(data);
      for (String prior : backgroundIds(current.data()))
        if (!remaining.contains(prior)) repository.removeAsset(accountId, prior);
    }
    return saved;
  }

  Profile profile(SessionHeaders headers) {
    long accountId = guard.requireSiteAccount(headers).accountId();
    Profile result = toProfile(accountId, repository.profile(accountId));
    guard.requireSiteAccount(headers);
    return result;
  }

  @Transactional
  public Profile patchProfile(SessionHeaders headers, JsonNode input, String bindingRevision) {
    long accountId = guard.lockSiteAccountForWrite(headers).accountId();
    guard.lockAccountData(accountId, true);
    guard.checkBindingRevision(accountId, bindingRevision);
    if (!input.isObject() || !(input.has("nickname") || input.has("avatarAssetId"))) {
      throw ApiFailure.invalidRequest();
    }
    var current = repository.profile(accountId);
    String nickname = current.nickname();
    String avatarId = current.avatarId();
    if (input.has("nickname")) {
      JsonNode value = input.path("nickname");
      if (!value.isNull() && (!value.isString() || value.asString().length() > 255)) {
        throw ApiFailure.invalidRequest();
      }
      nickname = value.isNull() ? "" : value.asString().strip();
      if (nickname.isEmpty()) nickname = null;
    }
    String originalId = current.originalId();
    JsonNode crop = current.crop();
    if (input.has("avatarAssetId")) {
      JsonNode original = input.path("avatarOriginalAssetId");
      originalId =
          original.isNull() || original.isMissingNode()
              ? null
              : requireAsset(accountId, original, "avatar");
      crop = input.get("avatarCrop");
      if (crop != null && crop.isNull()) crop = null;
      JsonNode value = input.path("avatarAssetId");
      avatarId = value.isNull() ? null : requireAsset(accountId, value, "avatar");
    }
    if (avatarId == null && originalId != null) throw ApiFailure.invalidRequest();
    if (crop != null) {
      if (originalId == null || avatarId == null) throw ApiFailure.invalidRequest();
      validateCrop(crop);
    }
    repository.saveProfile(accountId, nickname, avatarId, originalId, crop);
    for (String previous : new String[] {current.avatarId(), current.originalId()}) {
      if (previous != null
          && !previous.equalsIgnoreCase(avatarId)
          && !previous.equalsIgnoreCase(originalId)) repository.removeAsset(accountId, previous);
    }
    return toProfile(accountId, repository.profile(accountId));
  }

  @Transactional
  public UploadedAsset upload(SessionHeaders headers, String kind, MultipartFile file)
      throws IOException {
    if (!kind.equals("avatar") && !kind.equals("background")) throw ApiFailure.invalidRequest();
    if (file.isEmpty()) throw ApiFailure.invalidRequest();
    if (file.getSize() > properties.assetMaxBytes()) throw ApiFailure.assetTooLarge();

    long accountId = guard.requireSiteAccount(headers).accountId();
    byte[] content = file.getBytes();
    String mimeType = AccountImageFormat.detect(content);
    guard.lockSiteAccountForWrite(headers);
    guard.lockAccountData(accountId, true);
    String id = UUID.randomUUID().toString();
    repository.insertAsset(accountId, id, kind, mimeType, content);
    return new UploadedAsset(id, kind, assetUrl(id));
  }

  Asset asset(SessionHeaders headers, String id) {
    long accountId = guard.requireSiteAccount(headers).accountId();
    Asset asset =
        repository.asset(accountId, canonicalAssetId(id)).orElseThrow(ApiFailure::notFound);
    guard.requireSiteAccount(headers);
    return asset;
  }

  private static Set<String> backgroundIds(JsonNode data) {
    var ids = new java.util.HashSet<String>();
    for (String section : Set.of("appearance", "player")) {
      JsonNode asset = data.path(section).path("background").path("assetId");
      if (asset.isString()) ids.add(canonicalAssetId(asset.asString()));
    }
    return ids;
  }

  private void validateBackground(long accountId, JsonNode background) {
    JsonNode asset = background.path("assetId");
    if (!asset.isMissingNode() && !asset.isNull()) requireAsset(accountId, asset, "background");
  }

  private String requireAsset(long accountId, JsonNode value, String kind) {
    if (!value.isString()) throw ApiFailure.invalidRequest();
    String id = canonicalAssetId(value.asString());
    if (!repository.assetKind(accountId, id).orElse("").equals(kind)) {
      throw ApiFailure.notFound();
    }
    return id;
  }

  private static String canonicalAssetId(String id) {
    if (!ASSET_ID.matcher(id).matches()) throw ApiFailure.invalidRequest();
    return id.toLowerCase(Locale.ROOT);
  }

  private static void validateCrop(JsonNode crop) {
    if (!crop.isObject() || crop.size() != 4) throw ApiFailure.invalidRequest();
    for (String key : Set.of("x", "y", "rotation", "zoom")) {
      JsonNode number = crop.path(key);
      if (!number.isNumber()
          || !Double.isFinite(number.asDouble())
          || Math.abs(number.asDouble()) > 1_000_000) throw ApiFailure.invalidRequest();
    }
    if (crop.path("zoom").asDouble() <= 0 || crop.path("rotation").asDouble() % 90 != 0)
      throw ApiFailure.invalidRequest();
  }

  private static String assetUrl(String id) {
    return "/api/v1/me/assets/" + id;
  }

  private static Profile toProfile(long accountId, ProfileRow row) {
    String id = row.avatarId() == null ? null : canonicalAssetId(row.avatarId());
    return new Profile(
        Long.toString(accountId),
        row.nickname() == null ? row.username() : row.nickname(),
        id == null ? null : assetUrl(id),
        id,
        row.originalId() == null ? null : canonicalAssetId(row.originalId()),
        row.crop());
  }

  record Profile(
      String accountId,
      String nickname,
      String avatarUrl,
      String avatarAssetId,
      String avatarOriginalAssetId,
      JsonNode avatarCrop) {}

  record UploadedAsset(String assetId, String kind, String url) {}
}
