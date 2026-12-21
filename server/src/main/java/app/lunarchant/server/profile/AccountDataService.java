package app.lunarchant.server.profile;

import app.lunarchant.server.ServiceProperties;
import app.lunarchant.server.account.AccountSessionGuard;
import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.internal.ApiFailure;
import app.lunarchant.server.profile.AccountDataRepository.Asset;
import app.lunarchant.server.profile.AccountDataRepository.ProfileRow;
import app.lunarchant.server.profile.AccountDataRepository.Snapshot;
import app.lunarchant.server.profile.AccountDataRepository.SnapshotKind;
import app.lunarchant.server.track.Track;
import jakarta.validation.Validator;
import java.io.IOException;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Service
class AccountDataService {

  private static final long MAX_VERSION = 9_007_199_254_740_991L;
  private static final Pattern ASSET_ID =
      Pattern.compile("[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}");
  private static final Set<String> MODES = Set.of("sequence", "shuffle", "repeat-one");

  private final AccountDataRepository repository;
  private final AccountSessionGuard guard;
  private final ServiceProperties properties;
  private final JsonMapper json;
  private final Validator validator;

  AccountDataService(
      AccountDataRepository repository,
      AccountSessionGuard guard,
      ServiceProperties properties,
      JsonMapper json,
      Validator validator) {
    this.repository = repository;
    this.guard = guard;
    this.properties = properties;
    this.json = json;
    this.validator = validator;
  }

  Snapshot snapshot(SessionHeaders headers, SnapshotKind kind) {
    long accountId = guard.requireActiveAccount(headers).accountId();
    Snapshot result = repository.snapshot(accountId, kind);
    guard.requireActiveAccount(headers);
    return result;
  }

  @Transactional
  public Snapshot saveSnapshot(SessionHeaders headers, SnapshotKind kind, JsonNode input) {
    long accountId = guard.lockActiveAccountForWrite(headers).accountId();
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
    if (repository.snapshot(accountId, kind).version() != version.asLong()) {
      throw ApiFailure.stateVersionConflict();
    }
    switch (kind) {
      case PLAYBACK -> validatePlayback(data);
      case SETTINGS -> {
        validateBackground(accountId, data.path("appearance").path("background"));
        validateBackground(accountId, data.path("player").path("background"));
      }
      case UI -> {}
    }
    Snapshot saved = new Snapshot(version.asLong() + 1, data);
    repository.saveSnapshot(accountId, kind, saved);
    return saved;
  }

  Profile profile(SessionHeaders headers) {
    long accountId = guard.requireActiveAccount(headers).accountId();
    Profile result = toProfile(accountId, repository.profile(accountId));
    guard.requireActiveAccount(headers);
    return result;
  }

  @Transactional
  public Profile patchProfile(SessionHeaders headers, JsonNode input) {
    long accountId = guard.lockActiveAccountForWrite(headers).accountId();
    String provider = guard.lockAccountData(accountId, true);
    if (!input.isObject() || !(input.has("nickname") || input.has("avatarAssetId"))) {
      throw ApiFailure.invalidRequest();
    }
    var current = repository.profile(accountId);
    String nickname = current.nickname();
    String avatarId = current.avatarId();
    if (input.has("nickname")) {
      JsonNode value = input.path("nickname");
      if (!value.isString() || value.asString().length() > 255) {
        throw ApiFailure.invalidRequest();
      }
      nickname = value.asString().strip();
      if (nickname.isEmpty()) nickname = null;
    }
    if (input.has("avatarAssetId")) {
      requireAvatarProvider(provider);
      JsonNode value = input.path("avatarAssetId");
      avatarId = value.isNull() ? null : requireAsset(accountId, value, "avatar");
    }
    repository.saveProfile(accountId, nickname, avatarId);
    return toProfile(accountId, repository.profile(accountId));
  }

  @Transactional
  public UploadedAsset upload(SessionHeaders headers, String kind, MultipartFile file)
      throws IOException {
    if (!kind.equals("avatar") && !kind.equals("background")) throw ApiFailure.invalidRequest();
    if (file.isEmpty()) throw ApiFailure.invalidRequest();
    if (file.getSize() > properties.assetMaxBytes()) throw ApiFailure.assetTooLarge();

    long accountId = guard.requireActiveAccount(headers).accountId();
    byte[] content = file.getBytes();
    String mimeType = AccountImageFormat.detect(content);
    guard.lockActiveAccountForWrite(headers);
    String provider = guard.lockAccountData(accountId, true);
    if (kind.equals("avatar")) requireAvatarProvider(provider);
    String id = UUID.randomUUID().toString();
    repository.insertAsset(accountId, id, kind, mimeType, content);
    return new UploadedAsset(id, kind, assetUrl(id));
  }

  Asset asset(SessionHeaders headers, String id) {
    long accountId = guard.requireActiveAccount(headers).accountId();
    Asset asset =
        repository.asset(accountId, canonicalAssetId(id)).orElseThrow(ApiFailure::notFound);
    guard.requireActiveAccount(headers);
    return asset;
  }

  private void validatePlayback(JsonNode data) {
    JsonNode current = data.path("currentTrack");
    JsonNode queue = data.path("queue");
    JsonNode time = data.path("currentTimeMs");
    JsonNode volume = data.path("volume");
    if (!queue.isArray()
        || !time.isIntegralNumber()
        || !time.canConvertToLong()
        || time.asLong() < 0
        || time.asLong() > MAX_VERSION
        || !volume.isNumber()
        || !Double.isFinite(volume.asDouble())
        || volume.asDouble() < 0
        || volume.asDouble() > 1
        || !MODES.contains(data.path("mode").asString(""))) {
      throw ApiFailure.invalidRequest();
    }
    if (!current.isNull()) validateTrack(current);
    queue.forEach(this::validateTrack);
  }

  private void validateTrack(JsonNode value) {
    if (!value.isObject()) throw ApiFailure.invalidRequest();
    try {
      Track track = json.treeToValue(value, Track.class);
      if (!validator.validate(track).isEmpty()) throw ApiFailure.invalidRequest();
      track.requireId(track.id());
    } catch (JacksonException failure) {
      throw ApiFailure.invalidRequest();
    }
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

  private static void requireAvatarProvider(String provider) {
    if (!provider.equals("kugou")) throw ApiFailure.accessDenied();
  }

  private static String assetUrl(String id) {
    return "/api/v1/me/assets/" + id;
  }

  private static Profile toProfile(long accountId, ProfileRow row) {
    String id = row.avatarId() == null ? null : canonicalAssetId(row.avatarId());
    return new Profile(
        Long.toString(accountId),
        row.nickname() == null ? row.platformNickname() : row.nickname(),
        id == null ? row.platformAvatarUrl() : assetUrl(id),
        id);
  }

  record Profile(String accountId, String nickname, String avatarUrl, String avatarAssetId) {}

  record UploadedAsset(String assetId, String kind, String url) {}
}
