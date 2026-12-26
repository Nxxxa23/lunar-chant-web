import type { PlaybackRequirement, TrackMembership } from './track'

export type MusicProvider = 'kugou' | 'netease' | 'qq'

export interface AuthSession {
  provider: MusicProvider
  userId: string
  cookie: string
  nickname?: string
  avatarUrl?: string | null
  displayAvatarUrl?: string | null
  hasVip?: boolean
}

export interface KugouCaptchaResult {
  // ok 表示短信验证码请求是否被酷狗服务接受。
  ok: boolean
  // message 是给用户看的提示，失败时会带上酷狗返回的错误信息。
  message: string
  // requiresVerification 表示酷狗要求先完成安全验证，通常是腾讯滑块。
  requiresVerification?: boolean
  // ssaCode 是酷狗返回的验证事件 id，后续获取验证配置时要带上它。
  ssaCode?: string
  // sid 是行为验证会话字段，由 main process 生成并只透传给酷狗。
  sid?: string
  // edt 是行为验证数据字段，由 main process 生成并只透传给酷狗。
  edt?: string
}

export interface KugouVerifyInfoResult {
  // eventId 是本次安全验证的事件 id，来自发送验证码失败时的 ssaCode。
  eventId: string
  // vType 表示酷狗要求的验证类型，23 通常是腾讯滑块。
  vType: number
  // txAppId 是腾讯验证码 SDK 需要的 appid，只有滑块验证时通常会返回。
  txAppId: string | null
  // raw 保留脱敏后的关键返回，方便页面调试展示，不包含 token/cookie。
  raw: Record<string, unknown>
}

export interface KugouVerifyUserParams {
  // eventId 是 getVerifyInfo / sendCaptcha 返回的验证事件 id。
  eventId: string
  // vType 是验证类型，23 表示腾讯滑块，32 表示短信/图形码类验证。
  vType: number
  // verifyCode 是最终提交给酷狗的验证结果，例如 KGCodeTX|{...}。
  verifyCode: string
  // sid 是行为验证会话字段，发送验证码触发风控时由 main process 返回。
  sid?: string
  // edt 是行为验证数据字段，发送验证码触发风控时由 main process 返回。
  edt?: string
}

export interface KugouVerifyUserResult {
  // ok 表示酷狗是否接受了这次安全验证。
  ok: boolean
  // message 是给用户看的验证结果提示。
  message: string
}

export interface KugouCodeLoginResult {
  // cookie 是登录成功后拼好的认证 Cookie，后续搜索、播放接口会带上它。
  cookie: string
  // userId 是酷狗返回的用户 id，展示登录状态时可以使用。
  userId: string
  // nickname 是酷狗账号昵称；接口未返回时为空。
  nickname?: string
  // avatarUrl 是酷狗账号头像；接口未返回时为空。
  avatarUrl?: string | null
  // message 是登录结果提示。
  message: string
}

export interface NeteaseQrKeyResult {
  key: string
}

export interface NeteaseQrImageResult {
  key: string
  qrUrl: string
  qrImage: string
}

export type NeteaseQrLoginStatus = 'waiting' | 'scanned' | 'expired' | 'authorized'

export interface NeteaseQrCheckResult {
  status: NeteaseQrLoginStatus
  code: number
  message: string
  session?: AuthSession
}

export interface NeteaseCaptchaResult {
  ok: boolean
  message: string
}

export interface NeteaseCaptchaLoginResult {
  session: AuthSession
  message: string
}

export interface KugouSearchTrack {
  playbackRequirement?: PlaybackRequirement
  playbackMembership?: TrackMembership
  // id 是前端列表使用的稳定 id，优先来自酷狗 hash。
  id: string
  // title 是歌曲名。
  title: string
  // artist 是歌手名。
  artist: string
  // album 是专辑名。
  album: string
  // duration 是歌曲时长，单位秒。
  duration: number
  // coverUrl 是酷狗返回的封面图链接，没有时为 null。
  coverUrl: string | null
  // kugouHash 是后续解析播放地址和歌词时需要的 hash。
  kugouHash: string
  // kugouMixSongId 是后续获取详情时可能需要的 mixSongId / album_audio_id。
  kugouMixSongId: string | null
}

export interface KugouRankCard {
  id: string
  title: string
  description: string
  coverUrl: string | null
  rankId: string
  rankCid: string | null
}

export interface KugouRemotePlaylistTrack extends KugouSearchTrack {
  kugouFileId: string | null
}

export interface KugouRemotePlaylist {
  id: string
  title: string
  description: string
  coverUrl: string | null
  trackCount: number
  listId: string
  globalCollectionId: string | null
  ownerUserId: string | null
  tracks: KugouRemotePlaylistTrack[]
}

export interface RemotePlaylistTrack {
  playbackRequirement?: PlaybackRequirement
  id: string
  source: MusicProvider
  title: string
  artist: string
  album: string
  duration: number
  coverUrl: string | null
  kugouHash?: string
  kugouMixSongId?: string | null
  kugouFileId?: string | null
  neteaseId?: string
  qqSongMid?: string
  qqSongId?: string
  qqMediaMid?: string
}

export interface RemotePlaylist {
  id: string
  provider: MusicProvider
  title: string
  description: string
  coverUrl?: string | null
  listId: string
  globalCollectionId: string | null
  ownerUserId: string | null
  tracks: RemotePlaylistTrack[]
}

export interface RemotePlaylistMutationResult {
  ok: boolean
  message: string
  playlistId?: string
}

export interface RemoteFavoriteSnapshot {
  provider: MusicProvider
  trackIds: string[]
}
