import type { MusicProvider, RecommendSectionKey } from '@/shared/types'

export const musicProviderLabels: Record<MusicProvider, string> = {
  kugou: '酷狗',
  netease: '网易云',
  qq: 'QQ 音乐',
}

const kugouRecommendTitles: Record<RecommendSectionKey, string> = {
  vip: 'VIP 推荐',
  private: '私人专属好歌',
  treasure: '小众宝藏佳作',
  trend: '潮流尝鲜',
}

const neteaseRecommendTitles: Record<RecommendSectionKey, string> = {
  vip: '每日推荐',
  private: '私人雷达',
  treasure: '继续发现',
  trend: '更多好歌',
}

const qqRecommendTitles: Record<RecommendSectionKey, string> = {
  vip: 'QQ 推荐',
  private: '猜你喜欢',
  treasure: '新歌发现',
  trend: '热门好歌',
}

export function getMusicProviderLabel(provider: MusicProvider | null | undefined) {
  return provider ? musicProviderLabels[provider] : '音乐账号'
}

export function getRecommendSectionTitle(provider: MusicProvider | null | undefined, sectionKey: RecommendSectionKey) {
  if (provider === 'qq') {
    return qqRecommendTitles[sectionKey]
  }

  if (provider === 'netease') {
    return neteaseRecommendTitles[sectionKey]
  }

  return kugouRecommendTitles[sectionKey]
}
