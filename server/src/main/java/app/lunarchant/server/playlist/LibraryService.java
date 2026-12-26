package app.lunarchant.server.playlist;

import app.lunarchant.server.account.AccountSessionGuard;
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
import app.lunarchant.server.playlist.PlaylistModels.Member;
import app.lunarchant.server.playlist.PlaylistModels.Origin;
import app.lunarchant.server.playlist.PlaylistModels.PlatformPlaylist;
import app.lunarchant.server.playlist.PlaylistModels.Playlist;
import app.lunarchant.server.playlist.PlaylistModels.PlaylistList;
import app.lunarchant.server.track.Track;
import app.lunarchant.server.track.TrackRepository;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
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
    return read(
        headers,
        user -> {
          var items = repository.favoriteTracks(user);
          return new Favorites(items.stream().map(Track::id).toList(), items);
        });
  }

  FavoriteResult setFavorite(SessionHeaders headers, String trackId, FavoriteWrite input) {
    input.track().requireId(trackId);
    return write(
        headers,
        (user, now) -> {
          if (input.present())
            repository.setFavorite(user, saveLibraryTrack(user, input.track(), now), true);
          else
            repository
                .libraryTrackId(user, trackId)
                .ifPresent(id -> repository.setFavorite(user, id, false));
          return new FavoriteResult(trackId, input.present());
        });
  }

  Playlist create(SessionHeaders headers, CreatePlaylist input) {
    var members =
        input.tracks().stream().map(track -> new Member(track, null, Origin.LOCAL)).toList();
    var local = new PlatformPlaylist(null, null, null, null, input.title(), "", null, members);
    return write(headers, (user, now) -> playlist(user, createCopy(user, local, now, false)));
  }

  Playlist rename(SessionHeaders headers, String id, String title) {
    long key = playlistId(id);
    return write(
        headers,
        (user, now) -> {
          repository.rename(user, key, title);
          return playlist(user, key);
        });
  }

  void delete(SessionHeaders headers, String id) {
    long key = playlistId(id);
    write(
        headers,
        (user, now) -> {
          requireOwner(user, key);
          repository.deletePlaylist(user, key);
          return true;
        });
  }

  Playlist append(SessionHeaders headers, String id, Track track) {
    long key = playlistId(id);
    return write(
        headers,
        (user, now) -> {
          requireOwner(user, key);
          repository.appendLocalMember(key, saveLibraryTrack(user, track, now));
          return playlist(user, key);
        });
  }

  Playlist appendBatch(SessionHeaders headers, String id, List<Track> input) {
    long key = playlistId(id);
    var members = input.stream().map(track -> new Member(track, null, Origin.LOCAL)).toList();
    return write(
        headers,
        (user, now) -> {
          requireOwner(user, key);
          var trackIds = tracks.indexTracks(input, now);
          repository.appendMembers(key, members, trackIds);
          repository.indexMembers(user, key, now, false);
          return playlist(user, key);
        });
  }

  Playlist remove(SessionHeaders headers, String id, String memberId) {
    long key = playlistId(id);
    return write(
        headers,
        (user, now) -> {
          requireOwner(user, key);
          repository.removeMember(key, playlistId(memberId));
          return playlist(user, key);
        });
  }

  private void requireOwner(long user, long playlistId) {
    if (!repository.ownsPlaylist(user, playlistId)) throw ApiFailure.notFound();
  }

  Optional<ImportResult> receipt(SessionHeaders headers, ImportReceipt input) {
    return read(headers, user -> findImport(user, input));
  }

  private Optional<ImportResult> findImport(long user, ImportReceipt input) {
    if (!input.providerPlaylistId().equals(input.providerPlaylistId().strip()))
      throw ApiFailure.invalidRequest();
    guard.requireAuthorization(
        user, input.provider(), input.accountId(), input.credentialVersion());
    return repository.receipt(user, input).map(id -> importResult(user, id));
  }

  private ImportResult importResult(long user, long id) {
    return new ImportResult(playlist(user, id), repository.favorites(user));
  }

  ImportResult importPlaylist(SessionHeaders headers, ImportPlaylist input) {
    var source = input.playlist();
    for (Member member : source.members()) {
      if (member.origin() != Origin.REMOTE || !member.track().provider().equals(source.provider()))
        throw ApiFailure.invalidRequest();
    }
    return write(
        headers,
        (user, now) -> {
          var receipt = input.receipt();
          return findImport(user, receipt)
              .orElseGet(
                  () -> {
                    long key = createCopy(user, source, now, input.includeFavorites());
                    repository.recordImport(user, receipt, key);
                    return importResult(user, key);
                  });
        });
  }

  private long createCopy(
      long user, PlatformPlaylist input, LocalDateTime now, boolean includeFavorites) {
    long id = repository.savePlaylist(user, input, now);
    if (!input.members().isEmpty()) {
      var trackIds = tracks.indexTracks(input.members().stream().map(Member::track).toList(), now);
      repository.insertMembers(id, input.members(), trackIds);
      repository.indexMembers(user, id, now, includeFavorites);
    }
    return id;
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
    long accountId = guard.requireSiteAccount(headers).accountId();
    T result =
        transactions.execute(
            status -> {
              guard.lockAccountData(accountId, false);
              return query.apply(accountId);
            });
    guard.requireSiteAccount(headers);
    return Objects.requireNonNull(result);
  }

  private <T> T write(SessionHeaders headers, BiFunction<Long, LocalDateTime, T> operation) {
    for (int attempt = 1; ; attempt++) {
      try {
        return Objects.requireNonNull(
            transactions.execute(
                status -> {
                  long accountId = guard.lockSiteAccountForWrite(headers).accountId();
                  guard.lockAccountData(accountId, true);
                  return operation.apply(
                      accountId, LocalDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MILLIS));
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
}
