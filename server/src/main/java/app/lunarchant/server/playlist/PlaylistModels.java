package app.lunarchant.server.playlist;

import app.lunarchant.server.track.Track;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

final class PlaylistModels {

  private PlaylistModels() {}

  enum Origin {
    REMOTE,
    LOCAL
  }

  record Member(
      @NotNull @Valid Track track,
      @Size(max = 255) String providerEntryId,
      @NotNull Origin origin) {}

  record PlatformPlaylist(
      @NotNull String provider,
      @NotBlank @Size(max = 255) String providerPlaylistId,
      @Size(max = 255) String providerOwnerUserId,
      @Size(max = 255) String globalCollectionId,
      @NotBlank @Size(max = 510) String title,
      @NotNull String description,
      @Size(max = 2048) String coverUrl,
      @NotNull List<@NotNull @Valid Member> members) {}

  record SavedMember(String memberId, Track track, String providerEntryId, Origin origin) {}

  record Playlist(
      String id,
      String provider,
      String providerPlaylistId,
      String providerOwnerUserId,
      String globalCollectionId,
      String title,
      String description,
      String coverUrl,
      List<SavedMember> members,
      Instant syncedAt) {}

  record CreatePlaylist(
      @NotBlank @Size(max = 510) String title, @NotNull List<@NotNull @Valid Track> tracks) {}

  record RenamePlaylist(@NotBlank @Size(max = 510) String title) {}

  record ImportPlaylist(
      @NotNull UUID requestId,
      @NotNull @Valid PlatformPlaylist playlist,
      @NotNull Boolean includeFavorites,
      @NotBlank String accountId,
      @NotBlank String credentialVersion) {
    ImportReceipt receipt() {
      return new ImportReceipt(
          requestId,
          playlist.provider(),
          playlist.providerPlaylistId(),
          includeFavorites,
          accountId,
          credentialVersion);
    }
  }

  record ImportReceipt(
      @NotNull UUID requestId,
      @NotBlank String provider,
      @NotBlank @Size(max = 255) String providerPlaylistId,
      @NotNull Boolean includeFavorites,
      @NotBlank String accountId,
      @NotBlank String credentialVersion) {}

  record ImportResult(Playlist playlist, List<String> favoriteTrackIds) {}

  record PlaylistList(List<Playlist> items) {}

  record FavoriteWrite(@NotNull Boolean present, @NotNull @Valid Track track) {}

  record FavoriteResult(String trackId, boolean present) {}

  record Favorites(List<String> trackIds, List<Track> items) {}

  record Library(List<Track> items) {}

  record TrackWrite(@Valid Track track, List<@NotNull @Valid Track> tracks) {}
}
