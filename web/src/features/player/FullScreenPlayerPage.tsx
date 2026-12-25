'use client'

import { useCallback, useMemo, type PointerEvent } from 'react'
import { ChevronDown, ListMusic, MoreHorizontal, Pause, Play, Plus, SkipBack, SkipForward } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { MusicAccountNotice } from '@/features/auth/MusicAccountNotice'
import { useAccountState } from '@/features/auth/useAccountState'
import type { AccountContext, Playlist } from '@/shared/contracts'
import { usePlayerPreferences } from './player-settings-panel/usePlayerPreferences'
import { cn } from '@/shared/lib/utils'
import { BackgroundLayer } from '@/shared/ui/BackgroundLayer'
import { Button } from '@/shared/ui/button'
import { AddToPlaylistPanel } from './add-to-playlist-panel/AddToPlaylistPanel'
import { PlayerGeneratedBackground } from './background/PlayerGeneratedBackground'
import { CoverPanel } from './cover-view/CoverPanel'
import { useCoverRotation } from './cover-view/useCoverRotation'
import { formatDuration, getSafeDuration, hexToRgba, seekByPointer } from './fullscreen-page/playerMath'
import { useFullScreenPlayerExit } from './fullscreen-page/useFullScreenPlayerExit'
import { useFullscreenLyrics } from './fullscreen-page/useFullscreenLyrics'
import { usePlayerKeyboardShortcuts } from './fullscreen-page/usePlayerKeyboardShortcuts'
import { usePlayerPanels } from './fullscreen-page/usePlayerPanels'
import { useVolumeOverlay } from './fullscreen-page/useVolumeOverlay'
import { LyricsPanel } from './lyrics-view/LyricsPanel'
import { usePlayerStore } from './playerStore'
import { PlayerSettingsPanel } from './player-settings-panel/PlayerSettingsPanel'
import { SpectrumProgressBars } from './progress-bar/SpectrumProgressBars'
import { QueuePanel } from './queue-panel/QueuePanel'
import { VolumeOverlay } from './volume-overlay/VolumeOverlay'

export function FullScreenPlayerPage({ intercepted = false }: { intercepted?: boolean }) {
  const router = useRouter()
  const { session, isHydrated, isSwitching, playerData, refreshAccount } = useAccountState()
  const authorized = !isSwitching && session.activeAccount?.authorizationStatus === 'AUTHORIZED'
  const accountId = isHydrated && !isSwitching ? session.activeAccount?.id : undefined
  const revision: number = session.revision
  const currentSession = useMemo<AccountContext | null>(() => accountId ? { accountId, revision } : null, [accountId, revision])
  const exit = useCallback(() => {
    if (intercepted) router.back()
    else router.replace('/')
  }, [intercepted, router])
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const queue = usePlayerStore((state) => state.queue)
  const playMode = usePlayerStore((state) => state.playMode)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const currentTime = usePlayerStore((state) => state.currentTime)
  const duration = usePlayerStore((state) => state.duration)
  const volume = usePlayerStore((state) => state.volume)
  const audioElement = usePlayerStore((state) => state.audioElement)
  const audioAnalyser = usePlayerStore((state) => state.audioAnalyser)
  const togglePlay = usePlayerStore((state) => state.togglePlay)
  const play = usePlayerStore((state) => state.play)
  const playTrack = usePlayerStore((state) => state.playTrack)
  const setPlayMode = usePlayerStore((state) => state.setPlayMode)
  const next = usePlayerStore((state) => state.next)
  const previous = usePlayerStore((state) => state.previous)
  const seek = usePlayerStore((state) => state.seek)
  const playlists: Playlist[] = currentSession ? playerData?.playlists ?? [] : []
  const {
    playerSettings, updatePlayerSetting, chooseBackground, clearBackground,
    setPlayerBackground, resetPlayerSettings, settingsError,
  } = usePlayerPreferences(currentSession, playerData?.settings.data)
  const safeDuration = getSafeDuration(duration, currentTrack?.duration)
  const shouldSpinCover = isPlaying && playerSettings.coverShape === 'circle' && playerSettings.coverSpin
  const coverRotationDeg = useCoverRotation(currentTrack?.id ?? null, shouldSpinCover)

  const playerPanels = usePlayerPanels({
    account: currentSession,
    refreshAccount,
    currentTrack,
    playlists,
  })
  const {
    closePlayerPanels,
    closeTransientPlayerUi: closeTransientPlayerPanels,
    handleConfirmAddToPlaylists,
    handleOpenAddToPlaylistPanel,
    handleOpenQueuePanel,
    handleOpenSettingsPanel,
    handleToggleAddTarget,
    isAddToPlaylistOpen,
    isQueueOpen,
    isSettingsOpen,
    selectedPlaylistIds,
    playlistError,
    savingPlaylists,
    setIsAddToPlaylistOpen,
    setIsQueueOpen,
    setIsSettingsOpen,
  } = playerPanels
  const { isVolumeOverlayOpen, setIsVolumeOverlayOpen, showVolumeOverlayTemporarily } = useVolumeOverlay()
  const closeTransientPlayerUi = useCallback(() => {
    closeTransientPlayerPanels()
    setIsVolumeOverlayOpen(false)
  }, [closeTransientPlayerPanels, setIsVolumeOverlayOpen])
  const { handleExitFullScreen, handleExitInteraction, isPageEntered, isPageExiting, isPageExitingRef } = useFullScreenPlayerExit({
    exit,
    onExitStart: closeTransientPlayerUi,
  })

  usePlayerKeyboardShortcuts({
    isPageExitingRef,
    onExitFullScreen: handleExitFullScreen,
    onShowVolumeOverlay: showVolumeOverlayTemporarily,
    onTogglePlay: () => { if (authorized) togglePlay() },
  })

  // 歌词加载、逐帧高亮、手动滚动暂停跟随都封装在 hook 里，页面只负责把计算结果传给 LyricsPanel。
  const fullscreenLyrics = useFullscreenLyrics({
    audioElement,
    currentSession: authorized ? currentSession : null,
    currentTime,
    lyricFontFamily: playerSettings.lyricFontFamily,
    lyricFontSize: playerSettings.lyricFontSize,
    lyricLineHeight: playerSettings.lyricLineHeight,
    lyricSyncOffsetMs: playerSettings.lyricSyncOffsetMs,
    onPlay: play,
    onSeek: seek,
    track: currentTrack,
  })
  const progress = safeDuration > 0 ? Math.min(100, Math.max(0, (currentTime / safeDuration) * 100)) : 0
  const coverIsCircle = playerSettings.coverShape === 'circle'

  function handleProgressPointer(event: PointerEvent<HTMLButtonElement>) {
    seek(seekByPointer(event.clientX, event.currentTarget, safeDuration))
  }

  return (
    <div
      className={cn(
        'app-region-no-drag fixed inset-0 z-[120] overflow-hidden text-app-text select-none',
        isPageExiting && 'pointer-events-none',
      )}
    >
      {!isPageExiting ? (
        <div className="app-region-no-drag fixed left-10 top-7 z-[999]">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn('player-control-button', 'app-region-no-drag pointer-events-auto')}
            aria-label="退出全屏播放器"
            disabled={isPageExiting}
            onClick={handleExitInteraction}
          >
            <ChevronDown />
          </Button>
        </div>
      ) : null}

      <VolumeOverlay isOpen={isVolumeOverlayOpen} volume={volume} />

      <div
        className={cn(
          'app-region-no-drag h-full overflow-hidden bg-app-bg shadow-[0_-28px_80px_rgba(0,0,0,0.34)] transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform',
          isPageEntered && !isPageExiting ? 'translate-y-0' : 'translate-y-full',
        )}
      >
        {playerSettings.backgroundMode === 'custom' ? (
          <BackgroundLayer config={playerSettings.background} />
        ) : (
          <PlayerGeneratedBackground
            audioAnalyser={audioAnalyser}
            coverUrl={currentTrack?.coverUrl ?? null}
            isPlaying={isPlaying}
            orbMode={playerSettings.orbMode}
          />
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-52 bg-gradient-to-t from-black/55 via-black/24 to-transparent" />

        <div className="relative z-10 grid h-full grid-rows-[60px_1fr_100px] overflow-hidden px-10 py-7">
          <header className="app-region-no-drag relative z-50 flex items-start justify-end">
            <MusicAccountNotice compact />
            <div className="app-region-no-drag relative z-50 flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('player-control-button', 'player-panel-trigger', isAddToPlaylistOpen && 'player-mode-selected')}
                aria-label="添加当前歌曲到歌单"
                disabled={!currentTrack || !authorized}
                onClick={handleOpenAddToPlaylistPanel}
              >
                <Plus />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('player-control-button', 'player-panel-trigger', isQueueOpen && 'player-mode-selected')}
                aria-label="打开播放列表"
                onClick={handleOpenQueuePanel}
              >
                <ListMusic />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('player-control-button', 'player-panel-trigger', isSettingsOpen && 'player-mode-selected')}
                aria-label="打开播放页设置"
                onClick={handleOpenSettingsPanel}
              >
                <MoreHorizontal />
              </Button>
            </div>
          </header>

          <main className="grid min-h-0 grid-cols-[minmax(160px,1fr)_minmax(160px,1.5fr)] items-stretch gap-0 overflow-hidden py-15">
            <CoverPanel
              coverIsCircle={coverIsCircle}
              coverRotationDeg={coverRotationDeg}
              currentTrack={currentTrack}
              titleColor={playerSettings.lyricActiveColor}
            />
            <LyricsPanel
              lyricsError={fullscreenLyrics.lyricsError}
              onRetryLyrics={fullscreenLyrics.retryLyrics}
              activeLyricIndex={fullscreenLyrics.activeLyricIndex}
              currentTime={fullscreenLyrics.currentTime}
              displayedLyrics={fullscreenLyrics.displayedLyrics}
              isUserScrollingLyrics={fullscreenLyrics.isUserScrollingLyrics}
              lyricActiveColor={playerSettings.lyricActiveColor}
              lyricColor={playerSettings.lyricColor}
              lyricFontFamily={playerSettings.lyricFontFamily}
              lyricFontSize={playerSettings.lyricFontSize}
              lyricGuideCenterY={fullscreenLyrics.lyricGuideCenterY}
              lyricLineGap={playerSettings.lyricLineHeight}
              lyricLineRefs={fullscreenLyrics.lyricLineElementsRef}
              lyricMotionMode={playerSettings.lyricMotionMode}
              lyricRippleEnabled={playerSettings.lyricRippleEnabled}
              lyricSyncOffsetMs={playerSettings.lyricSyncOffsetMs}
              lyricTranslateY={fullscreenLyrics.lyricTranslateY}
              lyrics={fullscreenLyrics.lyrics}
              onJumpToPreviewLyric={fullscreenLyrics.handleJumpToPreviewLyric}
              onWheel={fullscreenLyrics.handleLyricWheel}
              previewLyric={fullscreenLyrics.previewLyric}
              previewLyricIndex={fullscreenLyrics.previewLyricIndex}
              lyricAssistMode={playerSettings.lyricAssistMode}
              viewportRef={fullscreenLyrics.viewportRef}
            />
          </main>

          <footer className="app-region-no-drag mx-auto flex w-full max-w-3xl flex-col justify-end gap-5 pb-1">
            <div className="flex items-center gap-4 text-xs font-medium text-white/82 [text-shadow:0_1px_12px_rgba(0,0,0,0.55)]">
              <span className="w-11 text-right">{formatDuration(currentTime)}</span>
              <button
                type="button"
                className="group relative h-8 flex-1 cursor-pointer rounded-app-pill text-left"
                aria-label="拖动播放进度"
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId)
                  handleProgressPointer(event)
                }}
                onPointerMove={(event) => {
                  if (event.buttons !== 1) {
                    return
                  }

                  handleProgressPointer(event)
                }}
              >
                {playerSettings.showSpectrum ? (
                  <SpectrumProgressBars
                    key={currentTrack?.id ?? 'spectrum-empty'}
                    audioAnalyser={audioAnalyser}
                    color={playerSettings.spectrumColor}
                    colorMode={playerSettings.spectrumColorMode}
                    isPlaying={isPlaying}
                    maxHeightRatio={playerSettings.spectrumMaxHeight}
                    motionMode={playerSettings.spectrumMotion}
                    opacity={playerSettings.spectrumOpacity}
                    trackId={currentTrack?.id ?? null}
                  />
                ) : null}
                <span className="absolute left-0 right-0 top-1/2 z-[1] h-2 -translate-y-1/2 rounded-app-pill bg-black/30 ring-1 ring-white/14" />
                <span
                  className="absolute left-0 top-1/2 z-[3] h-2 -translate-y-1/2 rounded-app-pill"
                  style={{
                    backgroundColor: playerSettings.progressColor,
                    boxShadow: `0 0 20px ${hexToRgba(playerSettings.progressColor, 0.28)}`,
                    width: `${progress}%`,
                  }}
                />
                <span
                  className="absolute top-1/2 z-[4] size-3 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0 shadow-[0_8px_24px_rgba(0,0,0,0.42)] ring-1 ring-black/20 transition-opacity group-hover:opacity-100"
                  style={{ backgroundColor: playerSettings.progressColor, left: `${progress}%` }}
                />
              </button>
              <span className="w-11">{formatDuration(safeDuration)}</span>
            </div>

            <div className="flex items-center justify-center gap-5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('player-control-button', 'player-skip-control-motion')}
                data-skip-direction="previous"
                aria-label="上一首"
                disabled={!authorized}
                onClick={previous}
              >
                <SkipBack />
              </Button>
              <Button
                type="button"
                className={cn('player-control-button', 'player-primary-button', 'player-primary-control-motion')}
                aria-label={isPlaying ? '暂停' : '播放'}
                disabled={!currentTrack || !authorized}
                onClick={togglePlay}
              >
                {isPlaying ? <Pause className="size-6" /> : <Play className="size-6 fill-current stroke-current" />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('player-control-button', 'player-skip-control-motion')}
                data-skip-direction="next"
                aria-label="下一首"
                disabled={!authorized}
                onClick={next}
              >
                <SkipForward />
              </Button>
            </div>
          </footer>
        </div>

        {isAddToPlaylistOpen || isQueueOpen || isSettingsOpen ? (
          <button
            type="button"
            aria-label="关闭播放侧边弹窗"
            className="app-region-no-drag absolute inset-0 z-30 cursor-default bg-transparent"
            onClick={closePlayerPanels}
          />
        ) : null}

        <AddToPlaylistPanel
          currentTrack={currentTrack}
          isOpen={isAddToPlaylistOpen}
          playlists={playlists}
          selectedPlaylistIds={selectedPlaylistIds}
          error={playlistError}
          saving={savingPlaylists}
          onClose={() => setIsAddToPlaylistOpen(false)}
          onConfirm={handleConfirmAddToPlaylists}
          onTogglePlaylist={handleToggleAddTarget}
        />

        <QueuePanel
          currentTrack={currentTrack}
          isOpen={isQueueOpen}
          playMode={playMode}
          queue={queue}
          onClose={() => setIsQueueOpen(false)}
          onPlayModeChange={setPlayMode}
          onPlayTrack={(track) => playTrack(track, queue)}
        />

        <PlayerSettingsPanel
          background={playerSettings.background}
          backgroundMode={playerSettings.backgroundMode}
          orbMode={playerSettings.orbMode}
          showSpectrum={playerSettings.showSpectrum}
          coverShape={playerSettings.coverShape}
          coverSpin={playerSettings.coverSpin}
          isOpen={isSettingsOpen}
          lyricActiveColor={playerSettings.lyricActiveColor}
          lyricColor={playerSettings.lyricColor}
          lyricFontFamily={playerSettings.lyricFontFamily}
          lyricFontSize={playerSettings.lyricFontSize}
          lyricLineHeight={playerSettings.lyricLineHeight}
          lyricSyncOffsetMs={playerSettings.lyricSyncOffsetMs}
          lyricAssistMode={playerSettings.lyricAssistMode}
          lyricMotionMode={playerSettings.lyricMotionMode}
          lyricRippleEnabled={playerSettings.lyricRippleEnabled}
          progressColor={playerSettings.progressColor}
          spectrumColor={playerSettings.spectrumColor}
          spectrumColorMode={playerSettings.spectrumColorMode}
          spectrumMaxHeight={playerSettings.spectrumMaxHeight}
          spectrumMotion={playerSettings.spectrumMotion}
          spectrumOpacity={playerSettings.spectrumOpacity}
          onBackgroundAssetSelect={chooseBackground}
          onOrbModeChange={(value) => updatePlayerSetting('orbMode', value)}
          onShowSpectrumChange={(value) => updatePlayerSetting('showSpectrum', value)}
          onBackgroundChange={setPlayerBackground}
          onClose={() => setIsSettingsOpen(false)}
          error={settingsError}
          onCoverShapeChange={(value) => updatePlayerSetting('coverShape', value)}
          onCoverSpinChange={(value) => updatePlayerSetting('coverSpin', value)}
          onLyricActiveColorChange={(value) => updatePlayerSetting('lyricActiveColor', value)}
          onLyricColorChange={(value) => updatePlayerSetting('lyricColor', value)}
          onLyricFontFamilyChange={(value) => updatePlayerSetting('lyricFontFamily', value)}
          onLyricFontSizeChange={(value) => updatePlayerSetting('lyricFontSize', value)}
          onLyricLineHeightChange={(value) => updatePlayerSetting('lyricLineHeight', value)}
          onLyricSyncOffsetMsChange={(value) => updatePlayerSetting('lyricSyncOffsetMs', value)}
          onLyricAssistModeChange={(value) => updatePlayerSetting('lyricAssistMode', value)}
          onLyricMotionModeChange={(value) => updatePlayerSetting('lyricMotionMode', value)}
          onLyricRippleEnabledChange={(value) => updatePlayerSetting('lyricRippleEnabled', value)}
          onProgressColorChange={(value) => updatePlayerSetting('progressColor', value)}
          onSpectrumColorChange={(value) => updatePlayerSetting('spectrumColor', value)}
          onSpectrumColorModeChange={(value) => updatePlayerSetting('spectrumColorMode', value)}
          onSpectrumMaxHeightChange={(value) => updatePlayerSetting('spectrumMaxHeight', value)}
          onSpectrumMotionChange={(value) => updatePlayerSetting('spectrumMotion', value)}
          onSpectrumOpacityChange={(value) => updatePlayerSetting('spectrumOpacity', value)}
          onReset={resetPlayerSettings}
          onUseGeneratedBackground={clearBackground}
        />
      </div>
    </div>
  )
}
