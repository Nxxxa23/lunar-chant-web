import { useCallback, useEffect, useRef, useState } from 'react'
import type { AccountContext } from '@/shared/contracts'
import type { Track } from '@/shared/types'
import { addMember } from '@/features/favorites/remotePlaylistApi'
import { getErrorMessage } from '@/shared/lib/error'
import { fromProviderTrack } from '@/shared/lib/trackContract'
import { getPlaybackScope } from '../playbackPersistence'

interface PanelOptions {
  account: AccountContext | null
  currentTrack: Track | null
}

export function usePlayerPanels({ account, currentTrack }: PanelOptions) {
  const [panel, setPanel] = useState<'queue' | 'settings' | 'playlist' | null>(null)
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<string[]>([])
  const [playlistError, setPlaylistError] = useState<string>()
  const [savingPlaylists, setSavingPlaylists] = useState(false)
  const pending = useRef(false)
  const closePlayerPanels = useCallback(() => setPanel(null), [])

  useEffect(() => {
    if (!panel) return
    function closeFromOutside(event: Event) {
      const element = event.target
      if (element instanceof Element && element.closest('.player-side-panel, .player-panel-trigger')) return
      closePlayerPanels()
    }
    window.addEventListener('pointerdown', closeFromOutside, true)
    window.addEventListener('focusin', closeFromOutside, true)
    return () => {
      window.removeEventListener('pointerdown', closeFromOutside, true)
      window.removeEventListener('focusin', closeFromOutside, true)
    }
  }, [panel, closePlayerPanels])

  function handleOpenAddToPlaylistPanel() {
    if (!currentTrack) return
    setPlaylistError(undefined)
    setSelectedPlaylistIds([])
    setPanel('playlist')
  }

  function handleToggleAddTarget(id: string) {
    setSelectedPlaylistIds((selected) => selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id])
  }

  async function handleConfirmAddToPlaylists() {
    if (pending.current || !account || !currentTrack?.source || selectedPlaylistIds.length === 0) return
    const track = fromProviderTrack(currentTrack.source, currentTrack)
    const scope = getPlaybackScope()
    if (!track || !scope || scope.account.accountId !== account.accountId || scope.account.revision !== account.revision) return

    pending.current = true
    setSavingPlaylists(true)
    setPlaylistError(undefined)
    const targets = [...new Set(selectedPlaylistIds)]
    try {
      const results = await Promise.allSettled(targets.map((id) => addMember(account, id, track)))
      if (getPlaybackScope() !== scope) return
      const failed = targets.filter((_, index) => results[index].status === 'rejected')
      if (failed.length) {
        setSelectedPlaylistIds(failed)
        const rejected = results.find((result) => result.status === 'rejected')
        const reason = getErrorMessage(rejected?.reason, '请重试。')
        setPlaylistError(failed.length === 1 ? '歌单未能更新。' + reason : '有 ' + failed.length + ' 个歌单未能更新。首个错误为 ' + reason)
      } else {
        closePlayerPanels()
      }
    } catch (error) {
      if (getPlaybackScope() === scope) setPlaylistError(getErrorMessage(error, '加入歌单失败，请重试。', '加入歌单'))
    } finally {
      pending.current = false
      setSavingPlaylists(false)
    }
  }

  return {
    closePlayerPanels,
    closeTransientPlayerUi: closePlayerPanels,
    handleConfirmAddToPlaylists,
    handleOpenAddToPlaylistPanel,
    handleOpenQueuePanel: () => setPanel('queue'),
    handleOpenSettingsPanel: () => setPanel('settings'),
    handleToggleAddTarget,
    isAddToPlaylistOpen: panel === 'playlist',
    isQueueOpen: panel === 'queue',
    isSettingsOpen: panel === 'settings',
    selectedPlaylistIds,
    playlistError,
    savingPlaylists,
    setIsAddToPlaylistOpen: (open: boolean) => setPanel(open ? 'playlist' : null),
    setIsQueueOpen: (open: boolean) => setPanel(open ? 'queue' : null),
    setIsSettingsOpen: (open: boolean) => setPanel(open ? 'settings' : null),
  }
}
