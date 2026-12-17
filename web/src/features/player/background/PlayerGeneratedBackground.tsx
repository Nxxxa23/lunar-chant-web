import type { PlayerOrbMode } from '@/shared/types'
import { MusicReactiveBackgroundLayer } from '../MusicReactiveBackgroundLayer'

interface PlayerGeneratedBackgroundProps {
  audioAnalyser: AnalyserNode | null
  coverUrl: string | null
  isPlaying: boolean
  orbMode: PlayerOrbMode
}

export function PlayerGeneratedBackground({ audioAnalyser, coverUrl, isPlaying, orbMode }: PlayerGeneratedBackgroundProps) {
  if (orbMode === 'static') {
    return <MusicReactiveBackgroundLayer audioAnalyser={null} coverUrl={coverUrl} isPlaying={false} />
  }

  return <MusicReactiveBackgroundLayer audioAnalyser={audioAnalyser} coverUrl={coverUrl} isPlaying={isPlaying} />
}
