import type { ReactNode } from 'react'
import { Circle, ListMusic, Palette as PaletteIcon, RotateCcw, Settings, Sparkles, Square } from 'lucide-react'
import type {
  PlayerLayout,
  LyricAssistMode,
  LyricFontFamily,
  LyricMotionMode,
  PlayerBackgroundMode,
  PlayerOrbMode,
  SpectrumColorMode,
  SpectrumMotionMode,
} from '@/shared/types'
import { cn } from '@/shared/lib/utils'
import type { AppBackgroundConfig } from '@/shared/types'
import { Button } from '@/shared/ui/button'
import { ColorPicker } from '@/shared/ui/ColorPicker'
import { PlayerModeButton } from '../shared/PlayerModeButton'
import { PlayerPanelHeader } from '../shared/PlayerPanelHeader'
import { playerModeSelectedClass, playerPanelButtonClass, playerPanelClass } from '../shared/playerPanelStyles'

const LYRIC_SYNC_OFFSET_STEP_MS = 50
const LYRIC_SYNC_OFFSET_LIMIT_MS = 500

interface PlayerSettingsPanelProps {
  layout: PlayerLayout
  onLayoutChange: (layout: PlayerLayout) => void
  background: AppBackgroundConfig
  backgroundMode: PlayerBackgroundMode
  coverShape: 'circle' | 'square'
  coverSpin: boolean
  isOpen: boolean
  error?: string
  orbMode: PlayerOrbMode
  lyricActiveColor: string
  lyricColor: string
  lyricFontFamily: LyricFontFamily
  lyricFontSize: number
  lyricLineHeight: number
  lyricSyncOffsetMs: number
  lyricAssistMode: LyricAssistMode
  lyricMotionMode: LyricMotionMode
  lyricRippleEnabled: boolean
  progressColor: string
  spectrumColor: string
  spectrumColorMode: SpectrumColorMode
  spectrumMaxHeight: number
  spectrumMotion: SpectrumMotionMode
  spectrumOpacity: number
  showSpectrum: boolean
  onBackgroundAssetSelect: () => void
  onBackgroundChange: (background: Partial<AppBackgroundConfig>) => void
  onClose: () => void
  onCoverShapeChange: (coverShape: 'circle' | 'square') => void
  onCoverSpinChange: (coverSpin: boolean) => void
  onLyricActiveColorChange: (lyricActiveColor: string) => void
  onLyricColorChange: (lyricColor: string) => void
  onLyricFontFamilyChange: (lyricFontFamily: LyricFontFamily) => void
  onLyricFontSizeChange: (lyricFontSize: number) => void
  onLyricLineHeightChange: (lyricLineHeight: number) => void
  onLyricSyncOffsetMsChange: (lyricSyncOffsetMs: number) => void
  onLyricAssistModeChange: (lyricAssistMode: LyricAssistMode) => void
  onLyricMotionModeChange: (lyricMotionMode: LyricMotionMode) => void
  onLyricRippleEnabledChange: (lyricRippleEnabled: boolean) => void
  onProgressColorChange: (progressColor: string) => void
  onSpectrumColorChange: (spectrumColor: string) => void
  onSpectrumColorModeChange: (spectrumColorMode: SpectrumColorMode) => void
  onSpectrumMaxHeightChange: (spectrumMaxHeight: number) => void
  onSpectrumMotionChange: (spectrumMotion: SpectrumMotionMode) => void
  onSpectrumOpacityChange: (spectrumOpacity: number) => void
  onOrbModeChange: (orbMode: PlayerOrbMode) => void
  onReset: () => void
  onShowSpectrumChange: (showSpectrum: boolean) => void
  onUseGeneratedBackground: () => void
}

export function PlayerSettingsPanel({
  layout,
  onLayoutChange,
  background,
  backgroundMode,
  coverShape,
  coverSpin,
  isOpen,
  error,
  orbMode,
  lyricActiveColor,
  lyricColor,
  lyricFontFamily,
  lyricFontSize,
  lyricLineHeight,
  lyricSyncOffsetMs,
  lyricAssistMode,
  lyricMotionMode,
  lyricRippleEnabled,
  progressColor,
  spectrumColor,
  spectrumColorMode,
  spectrumMaxHeight,
  spectrumMotion,
  spectrumOpacity,
  showSpectrum,
  onBackgroundAssetSelect,
  onBackgroundChange,
  onClose,
  onCoverShapeChange,
  onCoverSpinChange,
  onLyricActiveColorChange,
  onLyricColorChange,
  onLyricFontFamilyChange,
  onLyricFontSizeChange,
  onLyricLineHeightChange,
  onLyricSyncOffsetMsChange,
  onLyricAssistModeChange,
  onLyricMotionModeChange,
  onLyricRippleEnabledChange,
  onProgressColorChange,
  onSpectrumColorChange,
  onSpectrumColorModeChange,
  onSpectrumMaxHeightChange,
  onSpectrumMotionChange,
  onSpectrumOpacityChange,
  onOrbModeChange,
  onReset,
  onShowSpectrumChange,
  onUseGeneratedBackground,
}: PlayerSettingsPanelProps) {
  return (
    <aside aria-hidden={!isOpen} inert={!isOpen} className={cn(playerPanelClass, isOpen ? 'player-side-panel-open' : 'player-side-panel-closed')}>
      <PlayerPanelHeader title="播放页设置" onClose={onClose}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn('h-8 rounded-app-pill px-3', playerPanelButtonClass)}
          onClick={onReset}
        >
          <RotateCcw className="size-3.5" />
          重置
        </Button>
      </PlayerPanelHeader>
      {error ? <p role="alert" className="mt-2 text-sm text-app-danger">{error}</p> : null}

      <div className="space-y-5 overflow-y-auto pr-1 scrollbar-hide">
        <SettingBlock title="播放页布局">
          <div className="grid grid-cols-2 gap-2">
            <PlayerModeButton active={layout === 'cover-left'} icon={<Circle />} label="封面在左" onClick={() => onLayoutChange('cover-left')} />
            <PlayerModeButton active={layout === 'lyrics-left'} icon={<ListMusic />} label="歌词在左" onClick={() => onLayoutChange('lyrics-left')} />
          </div>
        </SettingBlock>
        <SettingBlock title="歌词字体">
          <div className="grid grid-cols-2 gap-2">
            <FontChoiceButton active={lyricFontFamily === 'default'} fontFamily="default" label="默认" onClick={() => onLyricFontFamilyChange('default')} />
            <FontChoiceButton active={lyricFontFamily === 'serif'} fontFamily="serif" label="衬线" onClick={() => onLyricFontFamilyChange('serif')} />
            <FontChoiceButton active={lyricFontFamily === 'rounded'} fontFamily="rounded" label="圆润" onClick={() => onLyricFontFamilyChange('rounded')} />
            <FontChoiceButton active={lyricFontFamily === 'mono'} fontFamily="mono" label="等宽" onClick={() => onLyricFontFamilyChange('mono')} />
            <FontChoiceButton active={lyricFontFamily === 'elegant'} fontFamily="elegant" label="书写" onClick={() => onLyricFontFamilyChange('elegant')} />
          </div>
        </SettingBlock>

        <SettingBlock title={`歌词字号：${lyricFontSize}px`}>
          <input className="w-full accent-white" type="range" min="20" max="100" value={lyricFontSize} onChange={(event) => onLyricFontSizeChange(Number(event.target.value))} />
        </SettingBlock>

        <SettingBlock title={`歌词行距：${lyricLineHeight}px`}>
          <input className="w-full accent-white" type="range" min="0" max="200" value={lyricLineHeight} onChange={(event) => onLyricLineHeightChange(Number(event.target.value))} />
        </SettingBlock>

        <SettingBlock title={`歌词偏移：${formatLyricSyncOffset(lyricSyncOffsetMs)}`}>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={playerPanelButtonClass}
              aria-label="歌词延后 50ms"
              onClick={() => onLyricSyncOffsetMsChange(clamp(lyricSyncOffsetMs - LYRIC_SYNC_OFFSET_STEP_MS, -LYRIC_SYNC_OFFSET_LIMIT_MS, LYRIC_SYNC_OFFSET_LIMIT_MS))}
            >
              -
            </Button>
            <input
              className="min-w-0 flex-1 accent-white"
              type="range"
              min={-LYRIC_SYNC_OFFSET_LIMIT_MS}
              max={LYRIC_SYNC_OFFSET_LIMIT_MS}
              step={LYRIC_SYNC_OFFSET_STEP_MS}
              value={lyricSyncOffsetMs}
              onChange={(event) => onLyricSyncOffsetMsChange(Number(event.target.value))}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={playerPanelButtonClass}
              aria-label="歌词提前 50ms"
              onClick={() => onLyricSyncOffsetMsChange(clamp(lyricSyncOffsetMs + LYRIC_SYNC_OFFSET_STEP_MS, -LYRIC_SYNC_OFFSET_LIMIT_MS, LYRIC_SYNC_OFFSET_LIMIT_MS))}
            >
              +
            </Button>
          </div>
          <p className="mt-2 text-xs text-player-panel-muted">正数表示歌词提前，负数表示歌词延后。</p>
        </SettingBlock>

        <SettingBlock title="歌词辅助显示">
          <div className="grid grid-cols-3 gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn(lyricAssistMode === 'off' ? playerModeSelectedClass : playerPanelButtonClass)}
              onClick={() => onLyricAssistModeChange('off')}
            >
              关闭
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn(lyricAssistMode === 'translation' ? playerModeSelectedClass : playerPanelButtonClass)}
              onClick={() => onLyricAssistModeChange('translation')}
            >
              翻译
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn(lyricAssistMode === 'romanization' ? playerModeSelectedClass : playerPanelButtonClass)}
              onClick={() => onLyricAssistModeChange('romanization')}
            >
              罗马音
            </Button>
          </div>
        </SettingBlock>

        <SettingBlock title="歌词动效">
          <div className="grid grid-cols-2 gap-2">
            <PlayerModeButton active={lyricMotionMode === 'highlight'} icon={<Circle />} label="逐字高亮" onClick={() => onLyricMotionModeChange('highlight')} />
            <PlayerModeButton active={lyricMotionMode === 'pop'} icon={<Sparkles />} label="弹出歌词" onClick={() => onLyricMotionModeChange('pop')} />
          </div>
          {lyricMotionMode === 'pop' ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={cn('mt-3 w-full', lyricRippleEnabled ? playerModeSelectedClass : playerPanelButtonClass)}
                onClick={() => onLyricRippleEnabledChange(!lyricRippleEnabled)}
              >
                <Sparkles className="size-4" />
                涟漪光圈：{lyricRippleEnabled ? '开启' : '关闭'}
              </Button>
              <p className="mt-2 text-xs text-player-panel-muted">弹出模式会隐藏翻译和罗马音，只保留主歌词动效。</p>
            </>
          ) : null}
        </SettingBlock>

        <SettingBlock title="歌词颜色">
          <CompactColorPicker value={lyricColor} onChange={onLyricColorChange} />
        </SettingBlock>

        <SettingBlock title="高亮歌词颜色">
          <CompactColorPicker value={lyricActiveColor} onChange={onLyricActiveColorChange} />
        </SettingBlock>

        <SettingBlock title="进度条颜色">
          <CompactColorPicker value={progressColor} onChange={onProgressColorChange} />
        </SettingBlock>

        <SettingBlock title="频谱">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn('w-full', showSpectrum ? playerModeSelectedClass : playerPanelButtonClass)}
            onClick={() => onShowSpectrumChange(!showSpectrum)}
          >
            <ListMusic className="size-4" />
            进度条频谱：{showSpectrum ? '开启' : '关闭'}
          </Button>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <PlayerModeButton active={spectrumMotion === 'soft'} icon={<Circle />} label="柔和" onClick={() => onSpectrumMotionChange('soft')} />
            <PlayerModeButton active={spectrumMotion === 'electronic'} icon={<ListMusic />} label="电子" onClick={() => onSpectrumMotionChange('electronic')} />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <PlayerModeButton active={spectrumColorMode === 'static'} icon={<PaletteIcon />} label="固定颜色" onClick={() => onSpectrumColorModeChange('static')} />
            <PlayerModeButton active={spectrumColorMode === 'dynamic'} icon={<Settings />} label="动态变色" onClick={() => onSpectrumColorModeChange('dynamic')} />
          </div>

          {spectrumColorMode === 'static' ? (
            <div className="mt-4">
              <CompactColorPicker value={spectrumColor} onChange={onSpectrumColorChange} />
            </div>
          ) : null}

          <label className="mt-4 block text-xs text-player-panel-muted">
            透明度：{Math.round(spectrumOpacity * 100)}%
            <input className="mt-2 w-full accent-white" type="range" min="0.1" max="1" step="0.01" value={spectrumOpacity} onChange={(event) => onSpectrumOpacityChange(Number(event.target.value))} />
          </label>

          <label className="mt-4 block text-xs text-player-panel-muted">
            最大高度：{Math.round(spectrumMaxHeight * 100)}%
            <input className="mt-2 w-full accent-white" type="range" min="0.35" max="1" step="0.01" value={spectrumMaxHeight} onChange={(event) => onSpectrumMaxHeightChange(Number(event.target.value))} />
          </label>
        </SettingBlock>

        <SettingBlock title="背景模式">
          <div className="grid grid-cols-2 gap-2">
            <PlayerModeButton active={backgroundMode === 'orbs'} icon={<Circle />} label="光晕背景" onClick={onUseGeneratedBackground} />
            <PlayerModeButton active={backgroundMode === 'custom'} icon={<Settings />} label="自定义背景" onClick={onBackgroundAssetSelect} />
          </div>

          {backgroundMode === 'orbs' ? (
            <div className="mt-4 rounded-app-xl border border-player-panel-border bg-player-panel-surface p-3">
              <p className="mb-3 text-xs font-medium text-player-panel-muted">光晕模式</p>
              <div className="grid grid-cols-2 gap-2">
                <PlayerModeButton active={orbMode === 'static'} icon={<Circle />} label="静态" onClick={() => onOrbModeChange('static')} />
                <PlayerModeButton active={orbMode === 'dynamic'} icon={<Settings />} label="动态" onClick={() => onOrbModeChange('dynamic')} />
              </div>
            </div>
          ) : null}

          {backgroundMode === 'custom' ? (
            <div className="mt-4 rounded-app-xl border border-player-panel-border bg-player-panel-surface p-3">
              <Button type="button" variant="ghost" size="sm" className={cn('w-full', playerPanelButtonClass)} onClick={onBackgroundAssetSelect}>
                重新选择背景
              </Button>
              <label className="mt-4 block text-xs text-player-panel-muted">
                背景透明度：{Math.round(background.opacity * 100)}%
                <input
                  className="mt-2 w-full accent-white"
                  type="range"
                  min="0.1"
                  max="1"
                  step="0.01"
                  value={background.opacity}
                  disabled={background.mode === 'default'}
                  onChange={(event) => onBackgroundChange({ opacity: Number(event.target.value) })}
                />
              </label>
              <label className="mt-4 block text-xs text-player-panel-muted">
                背景模糊：{background.blur}px
                <input
                  className="mt-2 w-full accent-white"
                  type="range"
                  min="0"
                  max="32"
                  step="1"
                  value={background.blur}
                  disabled={background.mode === 'default'}
                  onChange={(event) => onBackgroundChange({ blur: Number(event.target.value) })}
                />
              </label>
            </div>
          ) : null}
        </SettingBlock>

        <SettingBlock title="封面形状">
          <div className="grid grid-cols-2 gap-2">
            <PlayerModeButton active={coverShape === 'circle'} icon={<Circle />} label="圆形" onClick={() => onCoverShapeChange('circle')} />
            <PlayerModeButton active={coverShape === 'square'} icon={<Square />} label="方形" onClick={() => onCoverShapeChange('square')} />
          </div>
          <Button type="button" variant="ghost" size="sm" className={cn('mt-3 w-full', coverSpin ? playerModeSelectedClass : playerPanelButtonClass)} onClick={() => onCoverSpinChange(!coverSpin)}>
            封面旋转：{coverSpin ? '开启' : '关闭'}
          </Button>
        </SettingBlock>
      </div>
    </aside>
  )
}

function SettingBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-app-xl border border-player-panel-border bg-player-panel-surface p-4">
      <p className="mb-3 text-sm font-medium text-player-panel-text">{title}</p>
      {children}
    </section>
  )
}

function FontChoiceButton({
  active,
  fontFamily,
  label,
  onClick,
}: {
  active: boolean
  fontFamily: LyricFontFamily
  label: string
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn('h-auto flex-col items-start gap-1 rounded-app-xl px-3 py-3', active ? playerModeSelectedClass : playerPanelButtonClass)}
      onClick={onClick}
    >
      <span className={cn('text-xs', active ? 'text-player-control-text/70' : 'text-player-panel-muted')}>{label}</span>
      <span
        className={cn('text-lg leading-none', active ? 'text-player-control-text' : 'text-player-panel-text')}
        style={{ fontFamily: getLyricFontFamilyValue(fontFamily) }}
      >
        LunarChant
      </span>
    </Button>
  )
}

function CompactColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return <ColorPicker showValue value={value} variant="compact" onChange={onChange} />

}

function getLyricFontFamilyValue(fontFamily: LyricFontFamily) {
  const fontFamilyMap: Record<LyricFontFamily, string> = {
    default: '"Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", sans-serif',
    serif: '"Noto Serif SC", "Songti SC", SimSun, serif',
    rounded: '"Microsoft JhengHei UI", "PingFang SC", "Microsoft YaHei UI", sans-serif',
    mono: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
    elegant: '"LXGW WenKai", KaiTi, STKaiti, cursive',
  }

  return fontFamilyMap[fontFamily]
}

function formatLyricSyncOffset(offsetMs: number) {
  if (offsetMs === 0) {
    return '0ms'
  }

  return offsetMs > 0 ? `提前 ${offsetMs}ms` : `延后 ${Math.abs(offsetMs)}ms`
}

function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value))
}
