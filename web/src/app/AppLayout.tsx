'use client'

import { useEffect, ViewTransition, type ReactNode } from 'react'
import { GeistSans } from 'geist/font/sans'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Settings, UserRound } from 'lucide-react'
import { useAccountState } from '@/features/auth/useAccountState'
import { useProfileStore } from '@/features/profile/profileStore'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { usePageScrollMemory } from '@/shared/lib/pageScrollMemory'
import { Button } from '@/shared/ui/button'
import { CachedImage } from '@/shared/ui/CachedImage'
import { VipBadge } from '@/shared/ui/VipBadge'
import { BackgroundLayer } from '../shared/ui/BackgroundLayer'
import { MiniPlayer } from '@/features/player/MiniPlayer'
import { AppSearchBar } from './AppSearchBar'
import { TopNavigation } from './TopNavigation'
import { PROFILE_PATH } from './navigation'

const browsePageTransition = { 'browse-page': 'browse-page-content', default: 'none' }

export function AppLayout({ children }: { children: ReactNode }) {
  const { session } = useAccountState()
  const currentSession = session.activeAccount
  const hasVip = currentSession?.vip
  const { avatarDataUrl, nickname } = useProfileStore((profile) => profile)
  const profileName = currentSession ? nickname : session.user?.username
  const displayAvatarUrl = currentSession?.provider === 'kugou'
    ? avatarDataUrl || currentSession.avatarUrl || null
    : currentSession?.avatarUrl ?? null
  const appearance = useSettingsStore((state) => state.appearance)
  const pathname = usePathname()
  const search = useSearchParams().toString()
  const pageScrollRef = usePageScrollMemory<HTMLDivElement>(`page:${pathname}${search ? '?' + search : ''}`, {
    deps: [pathname, search],
  })

  useEffect(() => {
    applyThemeVariables(appearance)
  }, [appearance])

  if (pathname === '/login' || pathname === '/register') return children

  return (
    <div data-theme={appearance.themeMode} className={`${GeistSans.variable} app-region-no-drag relative h-screen overflow-hidden bg-app-bg text-app-text`}>
      <BackgroundLayer config={appearance.background} showMoon={appearance.themeMode === 'night'} />

      <div className="relative z-10 grid h-full grid-rows-[96px_1fr_0px]">
        <header className="app-shell-reveal app-shell-reveal-header app-region-no-drag relative grid grid-cols-[1fr_auto_1fr] items-start px-9 pt-8">

          <div className="app-region-no-drag relative z-10 flex items-center gap-3">
            <ViewTransition
              name="entry-brand"
              default="none"
              share={{ default: 'none', 'auth-enter': 'auth-entry-brand' }}
              enter={{ default: 'none', 'auth-enter': 'auth-entry-nav' }}
            >
              <h1 className="app-brand flex items-center gap-3 text-[1.375rem] font-[550] tracking-[-0.045em]">
                <Image alt="" height={32} src="/auth-mark.png" unoptimized width={32} />
                LunarChant
              </h1>
            </ViewTransition>
            <Button asChild variant="ghost" size="icon" className="auth-entry-nav app-region-no-drag">
              <Link href="/settings" aria-label="打开设置">
                <Settings />
              </Link>
            </Button>
          </div>

          <TopNavigation />

          <div className="auth-entry-nav app-region-no-drag relative z-10 flex items-start justify-end gap-5">
            <AppSearchBar />

            <Link
              aria-current={pathname === PROFILE_PATH ? 'page' : undefined}
              aria-label={profileName ? `打开个人主页 · ${profileName}` : '打开个人主页'}
              className="app-region-no-drag flex h-9 min-w-0 items-center gap-2.5 rounded-full text-sm text-app-muted transition-colors hover:text-app-text"
              href={PROFILE_PATH}
              transitionTypes={pathname === PROFILE_PATH ? undefined : ['browse-page']}
            >
              <span className="relative flex size-8 shrink-0 items-center justify-center">
                {displayAvatarUrl ? (
                  <CachedImage alt="个人头像" className="size-full rounded-full object-cover" imageSize={96} src={displayAvatarUrl} />
                ) : (
                  <UserRound />
                )}
                {hasVip ? <VipBadge className="absolute right-0 top-0 size-3 text-[6px]" /> : null}
              </span>
              <span className="max-w-32 truncate">{profileName}</span>
            </Link>
          </div>
        </header>

        <ViewTransition default="none" update={browsePageTransition}>
          <main ref={pageScrollRef} className="auth-entry-content app-shell-reveal app-shell-reveal-main app-region-no-drag min-h-0 overflow-y-auto px-9 scrollbar-hide">
            {children}
          </main>
        </ViewTransition>
        <MiniPlayer />

      </div>
    </div>
  )
}

function applyThemeVariables(appearance: ReturnType<typeof useSettingsStore.getState>['appearance']) {
  const rootStyle = document.documentElement.style
  const commonVariables = {
    '--color-text': appearance.textColor,
    '--color-text-muted': appearance.mutedTextColor,
    '--color-accent': appearance.accentColor,
    '--color-accent-soft': hexToRgba(appearance.accentColor, 0.16),
    '--color-accent-strong': appearance.accentColor,
  }
  const themeVariables =
    appearance.themeMode === 'day'
      ? {
          '--color-bg': '#edf1f7',
          '--color-bg-soft': '#f7f9fc',
          '--color-sidebar': '#eef2f7',
          '--color-player-bar': '#f4f7fb',
          '--color-panel': 'rgba(255, 255, 255, 0.58)',
          '--color-panel-strong': '#ffffff',
          '--color-border': 'rgba(16, 24, 39, 0.1)',
          '--color-border-strong': 'rgba(16, 24, 39, 0.18)',
          '--color-text-subtle': '#7a8494',
          '--background-overlay-opacity': '0.16',
          '--modal-backdrop': 'rgba(16, 24, 39, 0.22)',
          '--control-solid-bg': '#101827',
          '--control-solid-bg-hover': '#263142',
          '--control-solid-text': '#ffffff',
        }
      : {
          '--color-bg': '#070a10',
          '--color-bg-soft': '#0d1119',
          '--color-sidebar': '#171b22',
          '--color-player-bar': '#1a1e28',
          '--color-panel': 'rgba(28, 32, 41, 0.82)',
          '--color-panel-strong': '#252a34',
          '--color-border': 'rgba(255, 255, 255, 0.1)',
          '--color-border-strong': 'rgba(255, 255, 255, 0.18)',
          '--color-text-subtle': '#727987',
          '--background-overlay-opacity': '0.48',
          '--modal-backdrop': 'rgba(7, 10, 16, 0.38)',
          '--control-solid-bg': '#f6f7fb',
          '--control-solid-bg-hover': '#ffffff',
          '--control-solid-text': '#070a10',
        }

  Object.entries({ ...themeVariables, ...commonVariables }).forEach(([key, value]) => {
    rootStyle.setProperty(key, value)
  })
}

function hexToRgba(hex: string, alpha: number) {
  const normalized = hex.replace('#', '')

  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return `rgba(246, 247, 251, ${alpha})`
  }

  const red = Number.parseInt(normalized.slice(0, 2), 16)
  const green = Number.parseInt(normalized.slice(2, 4), 16)
  const blue = Number.parseInt(normalized.slice(4, 6), 16)

  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}
