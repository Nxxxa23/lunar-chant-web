import type { PlatformCredential, PlatformPlaylist, Track } from '@/shared/contracts'
import type { KugouRemotePlaylist, RemotePlaylist, RemotePlaylistMutationResult } from '@/shared/types'
import { fromProviderTrack, toViewTrack } from '@/shared/lib/trackContract'
import {
  addKugouRemotePlaylistTracks, createKugouRemotePlaylist, deleteKugouRemotePlaylist,
  getKugouFavoriteSnapshot, getKugouUserPlaylists, removeKugouRemotePlaylistTracks,
} from './kugouService'
import {
  addNeteaseRemotePlaylistTracks, createNeteaseRemotePlaylist, deleteNeteaseRemotePlaylist,
  getNeteaseUserPlaylists, removeNeteaseRemotePlaylistTracks,
} from './neteaseService'
import { getQqUserPlaylists } from './qqMusicService'
import { PlatformError } from './request'

type Provider = PlatformCredential['provider']

function convertPlaylist(provider: Provider, playlist: RemotePlaylist | KugouRemotePlaylist): PlatformPlaylist {
  return {
    provider,
    providerPlaylistId: playlist.listId,
    providerOwnerUserId: playlist.ownerUserId,
    globalCollectionId: playlist.globalCollectionId,
    title: playlist.title,
    description: playlist.description,
    coverUrl: playlist.coverUrl ?? null,
    members: playlist.tracks.flatMap((raw) => {
      const track = fromProviderTrack(provider, raw)
      return track ? [{ track, providerEntryId: raw.kugouFileId ?? null, origin: 'REMOTE' }] : []
    }),
  }
}

export async function readPlaylists({ provider, credential }: PlatformCredential): Promise<PlatformPlaylist[]> {
  const lists = provider === 'kugou'
    ? await getKugouUserPlaylists(credential)
    : provider === 'netease'
      ? await getNeteaseUserPlaylists(credential)
      : await getQqUserPlaylists(credential)
  return lists.map((playlist) => convertPlaylist(provider, playlist))
}

function assertWritable(provider: Provider) {
  if (provider === 'qq') throw new PlatformError(405, 'PLATFORM_READ_ONLY', 'QQ 音乐歌单只支持读取')
}

function assertPlaylistId(providerPlaylistId: string) {
  if (!providerPlaylistId.trim()) throw new PlatformError(404, 'PLAYLIST_NOT_FOUND', '找不到对应的远程歌单')
}

function checked(result: RemotePlaylistMutationResult) {
  if (!result.ok) throw new PlatformError(502, 'PLATFORM_PLAYLIST_REJECTED', '音乐平台未完成歌单操作')
  return result
}

export async function createPlaylist({ provider, credential, title }: PlatformCredential & { title: string }) {
  assertWritable(provider)
  const name = title.trim()
  if (!name) throw new PlatformError(400, 'INVALID_TITLE', '请输入歌单名称')
  const result = checked(provider === 'kugou'
    ? await createKugouRemotePlaylist(credential, name)
    : await createNeteaseRemotePlaylist(credential, name))
  if (!result.playlistId) throw new PlatformError(502, 'PLAYLIST_ID_MISSING', '音乐平台未返回歌单标识')
  return { providerPlaylistId: result.playlistId }
}

export async function deletePlaylist({ provider, credential, providerPlaylistId }: PlatformCredential & { providerPlaylistId: string }) {
  assertWritable(provider)
  assertPlaylistId(providerPlaylistId)
  checked(provider === 'kugou'
    ? await deleteKugouRemotePlaylist(credential, providerPlaylistId)
    : await deleteNeteaseRemotePlaylist(credential, providerPlaylistId))
}

type MembershipInput = PlatformCredential & {
  providerPlaylistId: string
  track: Track
  providerEntryId?: string | null
  present: boolean
}

export async function setMembership({ provider, credential, providerPlaylistId, track, providerEntryId, present }: MembershipInput) {
  assertWritable(provider)
  assertPlaylistId(providerPlaylistId)
  if (track.provider !== provider) throw new PlatformError(400, 'TRACK_PROVIDER_MISMATCH', '歌曲与远程歌单的平台不同')

  const entry = { ...toViewTrack(track), kugouFileId: providerEntryId ?? undefined }
  if (provider === 'kugou') {
    if (!present && !providerEntryId) {
      throw new PlatformError(409, 'PROVIDER_ENTRY_ID_MISSING', '这首歌缺少酷狗 fileid，请先同步歌单后再试')
    }
    checked(await (present ? addKugouRemotePlaylistTracks : removeKugouRemotePlaylistTracks)(
      credential, providerPlaylistId, [entry],
    ))
    return
  }
  checked(await (present ? addNeteaseRemotePlaylistTracks : removeNeteaseRemotePlaylistTracks)(
    credential, providerPlaylistId, [entry],
  ))
}

const keywords: Record<Provider, string[]> = {
  kugou: ['我喜欢', '我喜欢的音乐', '喜欢', '我的喜欢', '收藏'],
  netease: ['我喜欢的音乐', '我喜欢', '喜欢'],
  qq: ['我喜欢', '我喜欢的音乐', '喜欢', '收藏'],
}

function normalizedTitle(title: string) {
  return title.replace(/\s/g, '').toLowerCase()
}

function favoriteScore(playlist: PlatformPlaylist) {
  const title = normalizedTitle(playlist.title)
  return (title === '我喜欢' || title === '我喜欢的音乐' ? 100_000 : 0) + playlist.members.length
}

export function findFavoritePlaylist(provider: Provider, playlists: PlatformPlaylist[]) {
  return playlists.filter((playlist) => playlist.provider === provider &&
    keywords[provider].some((keyword) => normalizedTitle(playlist.title).includes(keyword)))
    .sort((left, right) => favoriteScore(right) - favoriteScore(left))[0] ?? null
}

export async function setFavorite(input: PlatformCredential & { track: Track; present: boolean }) {
  assertWritable(input.provider)
  const playlist = findFavoritePlaylist(input.provider, await readPlaylists(input))
  if (!playlist) throw new PlatformError(409, 'FAVORITE_PLAYLIST_MISSING', '还没有同步到远程“我喜欢”歌单，请先同步歌单')
  const entry = playlist.members.find((member) => member.track.id === input.track.id)
  if (input.present === Boolean(entry)) return
  await setMembership({ ...input, providerPlaylistId: playlist.providerPlaylistId, providerEntryId: entry?.providerEntryId })
}

export async function readFavorites({ provider, credential, playlists, knownTracks }: PlatformCredential & {
  playlists: PlatformPlaylist[]
  knownTracks: Track[]
}) {
  const playlist = findFavoritePlaylist(provider, playlists)
  if (playlist) return { trackIds: [...new Set(playlist.members.map(({ track }) => track.id))] }
  if (provider === 'kugou') {
    const result = await getKugouFavoriteSnapshot(credential, knownTracks.filter((track) => track.provider === provider).map((track) => toViewTrack(track)))
    return { trackIds: result.trackIds }
  }
  return { trackIds: [] }
}
