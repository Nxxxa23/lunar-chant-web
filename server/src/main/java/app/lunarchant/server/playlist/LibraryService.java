package app.lunarchant.server.playlist;

import app.lunarchant.server.account.AccountSessionGuard;
import app.lunarchant.server.account.SessionHeaders;
import app.lunarchant.server.internal.ApiFailure;
import app.lunarchant.server.playlist.LibraryRepository.SavedPlaylist;
import app.lunarchant.server.playlist.PlaylistModels.FavoriteResult;
import app.lunarchant.server.playlist.PlaylistModels.FavoriteWrite;
import app.lunarchant.server.playlist.PlaylistModels.Favorites;
import app.lunarchant.server.playlist.PlaylistModels.Library;
import app.lunarchant.server.playlist.PlaylistModels.Origin;
import app.lunarchant.server.playlist.PlaylistModels.PlatformPlaylist;
import app.lunarchant.server.playlist.PlaylistModels.Playlist;
import app.lunarchant.server.playlist.PlaylistModels.PlaylistList;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotResult;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotTrackResult;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotTrackWrite;
import app.lunarchant.server.playlist.PlaylistModels.SnapshotWrite;
import app.lunarchant.server.track.Track;
import app.lunarchant.server.track.TrackRepository;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.BiFunction;
import java.util.function.LongFunction;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class LibraryService {

  private static final int WRITE_ATTEMPTS = 3;
  private final LibraryRepository repository;
  private final TrackRepository tracks;
  private final AccountSessionGuard guard;
  private final TransactionTemplate transactions;

  LibraryService(
      LibraryRepository repository,
      TrackRepository tracks,
      AccountSessionGuard guard,
      PlatformTransactionManager transactionManager) {
    this.repository = repository;
    this.tracks = tracks;
    this.guard = guard;
    this.transactions = new TransactionTemplate(transactionManager);
  }

  PlaylistList playlists(SessionHeaders headers) {
    return read(headers, accountId -> new PlaylistList(repository.playlists(accountId, null)));
  }

  Playlist playlist(SessionHeaders headers, String id) {
    long playlistId = playlistId(id);
    return read(headers, accountId -> playlist(accountId, playlistId));
  }

  Library library(SessionHeaders headers) {
    return read(headers, accountId -> new Library(repository.library(accountId)));
  }

  Favorites favorites(SessionHeaders headers) {
    return read(headers, accountId -> new Favorites(repository.favorites(accountId)));
  }

  Track addLibraryTrack(SessionHeaders headers, String trackId, Track track) {
    track.requireId(trackId);
    return write(
        headers,
        (scope, now) -> {
          saveLibraryTrack(scope.accountId(), track, now);
          return track;
        });
  }

  SnapshotTrackResult addSnapshotTrack(
      SessionHeaders headers, String id, String trackId, SnapshotTrackWrite input) {
    long playlistId = playlistId(id);
    if (!input.present()) {
      throw ApiFailure.invalidRequest();
    }
    input.track().requireId(trackId);
    return write(
        headers,
        (scope, now) -> {
          long accountId = scope.accountId();
          if (!repository.ownsPlaylist(accountId, playlistId)) {
            throw ApiFailure.notFound();
          }
          long storedTrackId = saveLibraryTrack(accountId, input.track(), now);
          repository.appendLocalMember(accountId, playlistId, storedTrackId);
          return new SnapshotTrackResult(playlist(accountId, playlistId), true);
        });
  }

  FavoriteResult setFavorite(SessionHeaders headers, String trackId, FavoriteWrite input) {
    Track.requireCanonicalId(trackId);
    if (input.track() != null) {
      input.track().requireId(trackId);
    }
    return write(
        headers,
        (scope, now) -> {
          long accountId = scope.accountId();
          if (input.track() != null) {
            long storedTrackId = saveLibraryTrack(accountId, input.track(), now);
            repository.setFavorite(accountId, storedTrackId, input.present());
          } else {
            var stored = repository.libraryTrackId(accountId, trackId);
            if (input.present() && stored.isEmpty()) {
              throw ApiFailure.notFound();
            }
            stored.ifPresent(id -> repository.setFavorite(accountId, id, input.present()));
          }
          return new FavoriteResult(trackId, input.present());
        });
  }

  SnapshotResult saveSnapshot(SessionHeaders headers, SnapshotWrite input) {
    boolean replaceAll =
        switch (input.mode()) {
          case "replaceAll" -> true;
          case "merge" -> false;
          default -> throw ApiFailure.invalidRequest();
        };
    Set<String> removed =
        input.removedProviderIds() == null ? Set.of() : new HashSet<>(input.removedProviderIds());
    Set<String> incoming = new HashSet<>();
    for (PlatformPlaylist item : input.items()) {
      String providerId = item.providerPlaylistId();
      if (!providerId.equals(providerId.strip())
          || !incoming.add(providerId)
          || removed.contains(providerId)) {
        throw ApiFailure.invalidRequest();
      }
    }
    for (String providerId : removed) {
      if (!providerId.equals(providerId.strip())) {
        throw ApiFailure.invalidRequest();
      }
    }
    List<String> favoriteIds =
        input.favoriteTrackIds() == null
            ? null
            : input.favoriteTrackIds().stream().distinct().toList();
    if (favoriteIds != null) {
      favoriteIds.forEach(Track::requireCanonicalId);
    }

    return write(
        headers,
        (scope, now) -> {
          long accountId = scope.accountId();
          Map<String, Long> trackIds = importTracks(scope, input.items(), now);
          Map<String, SavedPlaylist> existing = repository.snapshotKeys(accountId);
          long nextOrder =
              replaceAll
                  ? 0
                  : existing.values().stream().mapToLong(SavedPlaylist::sortOrder).max().orElse(-1)
                      + 1;
          for (PlatformPlaylist item : input.items()) {
            SavedPlaylist previous = existing.get(item.providerPlaylistId());
            long order = replaceAll || previous == null ? nextOrder++ : previous.sortOrder();
            long id = repository.savePlaylist(accountId, previous, item, order, now);
            repository.replaceMembers(id, item.members(), trackIds);
          }
          existing.forEach(
              (providerId, item) -> {
                if (removed.contains(providerId)
                    || (replaceAll && !incoming.contains(providerId))) {
                  repository.deletePlaylist(accountId, item.id());
                }
              });
          if (favoriteIds != null) {
            List<Long> ids =
                favoriteIds.stream()
                    .map(
                        id ->
                            repository
                                .libraryTrackId(accountId, id)
                                .orElseThrow(ApiFailure::notFound))
                    .toList();
            repository.replaceFavorites(accountId, ids);
          }
          return new SnapshotResult(
              repository.playlists(accountId, null),
              now.toInstant(ZoneOffset.UTC),
              repository.favorites(accountId));
        });
  }

  private Map<String, Long> importTracks(
      Scope scope, List<PlatformPlaylist> playlists, LocalDateTime now) {
    Map<String, Track> ordered = new LinkedHashMap<>();
    for (PlatformPlaylist playlist : playlists) {
      if (!scope.provider().equals(playlist.provider())) {
        throw ApiFailure.accessDenied();
      }
      for (var member : playlist.members()) {
        Track track = member.track();
        if (member.origin() != Origin.REMOTE || !track.provider().equals(playlist.provider())) {
          throw ApiFailure.invalidRequest();
        }
        track.requireId(track.id());
        ordered.put(track.id(), track);
      }
    }
    // Lock shared track rows in a consistent order across accounts. Library order follows the
    // provider.
    Map<String, Long> ids = new HashMap<>();
    new TreeMap<>(ordered).forEach((id, track) -> ids.put(id, tracks.upsert(track, now)));
    ordered
        .keySet()
        .forEach(id -> repository.saveLibraryTrack(scope.accountId(), ids.get(id), now));
    return ids;
  }

  private long saveLibraryTrack(long accountId, Track track, LocalDateTime now) {
    long id = tracks.upsert(track, now);
    repository.saveLibraryTrack(accountId, id, now);
    return id;
  }

  private Playlist playlist(long accountId, long playlistId) {
    return repository.playlists(accountId, playlistId).stream()
        .findFirst()
        .orElseThrow(ApiFailure::notFound);
  }

  private <T> T read(SessionHeaders headers, LongFunction<T> query) {
    long accountId = guard.requireActiveAccount(headers).accountId();
    T result =
        transactions.execute(
            status -> {
              repository.lockAccount(accountId, false);
              return query.apply(accountId);
            });
    guard.requireActiveAccount(headers);
    return Objects.requireNonNull(result);
  }

  private <T> T write(SessionHeaders headers, BiFunction<Scope, LocalDateTime, T> operation) {
    for (int attempt = 1; ; attempt++) {
      try {
        return Objects.requireNonNull(
            transactions.execute(
                status -> {
                  long accountId = guard.lockActiveAccountForWrite(headers).accountId();
                  String provider = repository.lockAccount(accountId, true);
                  return operation.apply(
                      new Scope(accountId, provider),
                      LocalDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MILLIS));
                }));
      } catch (ConcurrencyFailureException | DuplicateKeyException failure) {
        if (attempt >= WRITE_ATTEMPTS) {
          throw failure;
        }
      }
    }
  }

  private static long playlistId(String id) {
    if (!id.matches("[1-9][0-9]{0,18}")) {
      throw ApiFailure.invalidRequest();
    }
    try {
      return Long.parseLong(id);
    } catch (NumberFormatException failure) {
      throw ApiFailure.invalidRequest();
    }
  }

  private record Scope(long accountId, String provider) {}
}
