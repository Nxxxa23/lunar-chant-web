package app.lunarchant.server.playlist;

import app.lunarchant.server.track.Track;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;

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
      @NotNull @Size(max = 510) String title,
      @NotNull String description,
      @Size(max = 2048) String coverUrl,
      @NotNull List<@NotNull @Valid Member> members) {}

  record Playlist(
      String id,
      String provider,
      String providerPlaylistId,
      String providerOwnerUserId,
      String globalCollectionId,
      String title,
      String description,
      String coverUrl,
      List<Member> members,
      Instant syncedAt) {}

  record SnapshotWrite(
      @NotNull String mode,
      @NotNull List<@NotNull @Valid PlatformPlaylist> items,
      List<@NotBlank @Size(max = 255) String> removedProviderIds,
      List<@NotBlank String> favoriteTrackIds) {}

  record SnapshotResult(List<Playlist> items, Instant syncedAt, List<String> favoriteTrackIds) {}

  record PlaylistList(List<Playlist> items) {}

  record SnapshotTrackWrite(@NotNull Boolean present, @NotNull @Valid Track track) {}

  record SnapshotTrackResult(Playlist playlist, boolean present) {}

  record FavoriteWrite(@NotNull Boolean present, @Valid Track track) {}

  record FavoriteResult(String trackId, boolean present) {}

  record Favorites(List<String> trackIds) {}

  record Library(List<Track> items) {}

  record TrackWrite(@NotNull @Valid Track track) {}
}
