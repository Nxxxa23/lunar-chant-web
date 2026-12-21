import type { MusicProvider } from '@/shared/contracts'

export const providerLabels: Record<MusicProvider, string> = {
  kugou: '酷狗',
  netease: '网易云',
  qq: 'QQ 音乐',
}

export function authErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && !(error instanceof TypeError) && error.message
    ? error.message
    : fallback
}
