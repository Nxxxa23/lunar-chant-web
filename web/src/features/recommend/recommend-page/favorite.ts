import { requestJson } from '@/shared/api/browser'
import type { AccountContext, Track } from '@/shared/contracts'

export async function saveTrackFavorite(account: AccountContext | undefined, track: Track, present: boolean) {
  if (!account) throw new Error('请先登录音乐账号后再收藏歌曲。')
  await requestJson('/favorites/' + encodeURIComponent(track.id), {
    method: 'PUT', account, json: { present, track },
  })
}
