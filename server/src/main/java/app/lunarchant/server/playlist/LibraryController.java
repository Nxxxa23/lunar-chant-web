package app.lunarchant.server.playlist;

import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.internal.ApiFailure;
import app.lunarchant.server.playlist.PlaylistModels.CreatePlaylist;
import app.lunarchant.server.playlist.PlaylistModels.FavoriteResult;
import app.lunarchant.server.playlist.PlaylistModels.FavoriteWrite;
import app.lunarchant.server.playlist.PlaylistModels.Favorites;
import app.lunarchant.server.playlist.PlaylistModels.ImportPlaylist;
import app.lunarchant.server.playlist.PlaylistModels.ImportReceipt;
import app.lunarchant.server.playlist.PlaylistModels.ImportResult;
import app.lunarchant.server.playlist.PlaylistModels.Library;
import app.lunarchant.server.playlist.PlaylistModels.Playlist;
import app.lunarchant.server.playlist.PlaylistModels.PlaylistList;
import app.lunarchant.server.playlist.PlaylistModels.RenamePlaylist;
import app.lunarchant.server.playlist.PlaylistModels.TrackWrite;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/v1")
class LibraryController {

  private final LibraryService library;

  LibraryController(LibraryService library) {
    this.library = library;
  }

  @GetMapping("/playlists")
  PlaylistList playlists(@RequestHeader HttpHeaders headers) {
    return library.playlists(SessionHeaders.from(headers));
  }

  @GetMapping("/playlists/{id}")
  Playlist playlist(@RequestHeader HttpHeaders headers, @PathVariable String id) {
    return library.playlist(SessionHeaders.from(headers), id);
  }

  @PostMapping("/playlists")
  @ResponseStatus(HttpStatus.CREATED)
  Playlist create(@RequestHeader HttpHeaders headers, @Valid @RequestBody CreatePlaylist input) {
    return library.create(SessionHeaders.from(headers), input);
  }

  @PatchMapping("/playlists/{id}")
  Playlist rename(
      @RequestHeader HttpHeaders headers,
      @PathVariable String id,
      @Valid @RequestBody RenamePlaylist input) {
    return library.rename(SessionHeaders.from(headers), id, input.title());
  }

  @DeleteMapping("/playlists/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void delete(@RequestHeader HttpHeaders headers, @PathVariable String id) {
    library.delete(SessionHeaders.from(headers), id);
  }

  @PostMapping("/playlists/{id}/members")
  Playlist append(
      @RequestHeader HttpHeaders headers,
      @PathVariable String id,
      @Valid @RequestBody TrackWrite input) {
    var session = SessionHeaders.from(headers);
    if (input.tracks() == null && input.track() != null)
      return library.append(session, id, input.track());
    if (input.track() != null || input.tracks() == null || input.tracks().isEmpty())
      throw ApiFailure.invalidRequest();
    return library.appendBatch(session, id, input.tracks());
  }

  @DeleteMapping("/playlists/{id}/members/{memberId}")
  Playlist remove(
      @RequestHeader HttpHeaders headers, @PathVariable String id, @PathVariable String memberId) {
    return library.remove(SessionHeaders.from(headers), id, memberId);
  }

  @PostMapping("/playlists/import")
  ImportResult importPlaylist(
      @RequestHeader HttpHeaders headers, @Valid @RequestBody ImportPlaylist input) {
    return library.importPlaylist(SessionHeaders.from(headers), input);
  }

  @PostMapping("/playlists/import/receipt")
  ResponseEntity<ImportResult> receipt(
      @RequestHeader HttpHeaders headers, @Valid @RequestBody ImportReceipt input) {
    return library
        .receipt(SessionHeaders.from(headers), input)
        .map(ResponseEntity::ok)
        .orElseGet(() -> ResponseEntity.noContent().build());
  }

  @GetMapping("/favorites")
  Favorites favorites(@RequestHeader HttpHeaders headers) {
    return library.favorites(SessionHeaders.from(headers));
  }

  @PutMapping("/favorites/{trackId}")
  FavoriteResult setFavorite(
      @RequestHeader HttpHeaders headers,
      @PathVariable String trackId,
      @Valid @RequestBody FavoriteWrite input) {
    return library.setFavorite(SessionHeaders.from(headers), trackId, input);
  }

  @GetMapping("/me/library")
  Library library(@RequestHeader HttpHeaders headers) {
    return library.library(SessionHeaders.from(headers));
  }
}
