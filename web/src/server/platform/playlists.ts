import type { PlatformCredential, PlatformPlaylist, RemoteList } from '@/shared/contracts'
import { fromProviderTrack } from '@/shared/lib/trackContract'
import { getKugouUserPlaylists, getKugouPlaylistTracks } from './kugouService'
import { getNeteaseUserPlaylists, getNeteasePlaylistTracks } from './neteaseService'
import { getQqUserPlaylists, getQqPlaylistTracks } from './qqMusicService'
import { readQqGatewayCredential } from './qqGateway'
import { sdkSession } from './qqSdk'
import { PlatformError } from './request'

export async function readRemoteLists({ provider, credential }: PlatformCredential, userId: string): Promise<RemoteList[]> {
  if (provider === 'kugou') return getKugouUserPlaylists(credential, userId)
  if (provider === 'netease') return getNeteaseUserPlaylists(credential, userId)
  const approved = readQqGatewayCredential(credential)
  if (approved) return (await import('./qqGatewayMusic')).qqGatewayPlaylists(approved)
  return getQqUserPlaylists(credential, userId)
}

function incomplete() {
  return new PlatformError(502, 'INCOMPLETE_PLAYLIST', '音乐平台未返回完整的歌单，请稍后重试')
}

export async function readRemotePlaylist({ provider, credential }: PlatformCredential, list: RemoteList): Promise<PlatformPlaylist> {
  const { providerPlaylistId, providerOwnerUserId, globalCollectionId, title, description, coverUrl } = list
  if (list.provider !== provider) throw incomplete()
  const approved = provider === 'qq' ? readQqGatewayCredential(credential) : undefined
  if (approved) {
    const members = await (await import('./qqGatewayMusic')).qqGatewayPlaylistMembers(approved, list)
    return { provider, providerPlaylistId, providerOwnerUserId, globalCollectionId, title, description, coverUrl, members }
  }
  const tracks = provider === 'kugou'
    ? await getKugouPlaylistTracks(list, credential)
    : provider === 'netease'
      ? await getNeteasePlaylistTracks(providerPlaylistId, credential)
      : await getQqPlaylistTracks(providerPlaylistId, credential)
  // NetEase trackIds are authoritative even when the displayed total is stale.
  if (provider === 'qq' && sdkSession(credential) && tracks.length !== list.trackCount) throw incomplete()
  if ((provider !== 'netease' || !tracks.length) && tracks.length < list.trackCount) throw incomplete()
  return {
    provider, providerPlaylistId, providerOwnerUserId, globalCollectionId, title, description, coverUrl,
    members: tracks.map((raw) => {
      const track = fromProviderTrack(provider, raw)
      if (!track) throw incomplete()
      return { track, providerEntryId: raw.kugouFileId ?? null, origin: 'REMOTE' }
    }),
  }
}
