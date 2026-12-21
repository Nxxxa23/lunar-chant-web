package app.lunarchant.server.playlist;

import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.playlist.PlaylistModels.FavoriteResult;
import app.lunarchant.server.playlist.PlaylistModels.FavoriteWrite;
import app.lunarchant.server.playlist.PlaylistModels.Favorites;
import app.lunarchant.server.playlist.PlaylistModels.Library;
import app.lunarchant.server.playlist.PlaylistModels.Playlist;
import app.lunarchant.server.playlist.PlaylistModels.PlaylistList;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotResult;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotTrackResult;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotTrackWrite;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotWrite;
import app.lunarchant.server.playlist.PlaylistModels.TrackWrite;
import app.lunarchant.server.track.Track;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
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

  @PutMapping("/playlists/snapshot")
  SnapshotResult saveSnapshot(
      @RequestHeader HttpHeaders headers, @Valid @RequestBody SnapshotWrite input) {
    return library.saveSnapshot(SessionHeaders.from(headers), input);
  }

  @PutMapping("/playlist-snapshots/{id}/tracks/{trackId}")
  SnapshotTrackResult addSnapshotTrack(
      @RequestHeader HttpHeaders headers,
      @PathVariable String id,
      @PathVariable String trackId,
      @Valid @RequestBody SnapshotTrackWrite input) {
    return library.addSnapshotTrack(SessionHeaders.from(headers), id, trackId, input);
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

  @PutMapping("/me/library/tracks/{trackId}")
  Track addTrack(
      @RequestHeader HttpHeaders headers,
      @PathVariable String trackId,
      @Valid @RequestBody TrackWrite input) {
    return library.addLibraryTrack(SessionHeaders.from(headers), trackId, input.track());
  }
}
