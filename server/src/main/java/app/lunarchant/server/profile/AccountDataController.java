package app.lunarchant.server.profile;

import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.internal.ApiFailure;
import app.lunarchant.server.profile.AccountDataRepository.Snapshot;
import app.lunarchant.server.profile.AccountDataRepository.SnapshotKind;
import app.lunarchant.server.profile.AccountDataService.Profile;
import app.lunarchant.server.profile.AccountDataService.UploadedAsset;
import java.io.IOException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/internal/v1/me")
class AccountDataController {

  private final AccountDataService accountData;

  AccountDataController(AccountDataService accountData) {
    this.accountData = accountData;
  }

  @GetMapping("/{resource:playback-state|settings|ui-state}")
  Snapshot snapshot(@RequestHeader HttpHeaders headers, @PathVariable String resource) {
    return accountData.snapshot(SessionHeaders.from(headers), kind(resource));
  }

  @PutMapping("/{resource:playback-state|settings|ui-state}")
  Snapshot saveSnapshot(
      @RequestHeader HttpHeaders headers,
      @PathVariable String resource,
      @RequestBody JsonNode input) {
    return accountData.saveSnapshot(SessionHeaders.from(headers), kind(resource), input);
  }

  @GetMapping("/profile")
  Profile profile(@RequestHeader HttpHeaders headers) {
    return accountData.profile(SessionHeaders.from(headers));
  }

  @PatchMapping("/profile")
  Profile patchProfile(@RequestHeader HttpHeaders headers, @RequestBody JsonNode input) {
    return accountData.patchProfile(SessionHeaders.from(headers), input);
  }

  @PostMapping(path = "/assets/{kind}", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  @ResponseStatus(HttpStatus.CREATED)
  UploadedAsset upload(
      @RequestHeader HttpHeaders headers,
      @PathVariable String kind,
      @RequestParam("file") MultipartFile file,
      MultipartHttpServletRequest request)
      throws IOException {
    if (request.getFiles("file").size() != 1
        || request.getMultiFileMap().size() != 1
        || !request.getParameterMap().isEmpty()) throw ApiFailure.invalidRequest();
    return accountData.upload(SessionHeaders.from(headers), kind, file);
  }

  @GetMapping("/assets/{id}")
  ResponseEntity<byte[]> asset(@RequestHeader HttpHeaders headers, @PathVariable String id) {
    var asset = accountData.asset(SessionHeaders.from(headers), id);
    return ResponseEntity.ok()
        .contentType(MediaType.parseMediaType(asset.mimeType()))
        .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(asset.content());
  }

  private static SnapshotKind kind(String resource) {
    return switch (resource) {
      case "playback-state" -> SnapshotKind.PLAYBACK;
      case "settings" -> SnapshotKind.SETTINGS;
      case "ui-state" -> SnapshotKind.UI;
      default -> throw ApiFailure.notFound();
    };
  }
}
