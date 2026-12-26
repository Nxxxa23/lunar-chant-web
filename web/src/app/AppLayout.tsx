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
import { BackgroundLayer } from '../shared/ui/BackgroundLayer'
import { MiniPlayer } from '@/features/player/MiniPlayer'
import { AppSearchBar } from './AppSearchBar'
import { TopNavigation } from './TopNavigation'
import { PROFILE_PATH } from './navigation'

const browsePageTransition = { 'browse-page': 'browse-page-content', default: 'none' }

export function AppLayout({ children }: { children: ReactNode }) {
  const { session } = useAccountState()
  const { avatarDataUrl, nickname } = useProfileStore((profile) => profile)
  const profileName = nickname || session.user?.username
  const displayAvatarUrl = avatarDataUrl
  const appearance = useSettingsStore((state) => state.appearance)
  const pathname = usePathname()
  const search = useSearchParams().toString()
  // 全屏播放器覆盖主内容时，共用的滚动容器仍属于底下的页面。
  const pageScrollKey = pathname === '/player' ? null : `page:${pathname}${search ? '?' + search : ''}`
  const pageScrollRef = usePageScrollMemory<HTMLElement>(pageScrollKey)

  useEffect(() => {
    applyThemeVariables(appearance)
  }, [appearance])

  if (pathname === '/login' || pathname === '/register') return children

  return (
    <div data-theme={appearance.themeMode} className={`${GeistSans.variable} app-region-no-drag relative h-dvh overflow-hidden bg-app-bg text-app-text`}>
      <BackgroundLayer config={appearance.background} showMoon={appearance.themeMode === 'night'} />

      <div className="relative z-10 grid h-full grid-rows-[124px_minmax(0,1fr)_0px] lg:grid-rows-[96px_minmax(0,1fr)_0px]">
        <header className="app-region-no-drag relative grid z-30 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 px-4 pt-3 sm:px-9 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:pt-8">

          <div className="app-region-no-drag relative z-10 flex items-center gap-3">
            <ViewTransition
              name="entry-brand"
              default="none"
              share={{ default: 'none', 'auth-enter': 'auth-entry-brand' }}
              enter={{ default: 'none', 'auth-enter': 'auth-entry-nav' }}
            >
              <h1 className="app-brand flex items-center gap-3 text-[1.375rem] font-[550] tracking-[-0.045em]">
                <Image alt="" height={32} src="/auth-mark.png" unoptimized width={32} />
                <span className="hidden sm:inline">LunarChant</span>
              </h1>
            </ViewTransition>
            <Button asChild variant="ghost" size="icon" className="auth-entry-nav app-region-no-drag">
              <Link
                href="/settings"
                aria-label="打开设置"
                transitionTypes={pathname === '/settings' ? undefined : ['browse-page']}
              >
                <Settings />
              </Link>
            </Button>
          </div>

          <TopNavigation />

          <div className="auth-entry-nav app-region-no-drag relative z-40 flex min-w-0 items-start justify-end gap-2 sm:gap-5">
            <AppSearchBar />

            <Link
              aria-current={pathname === PROFILE_PATH ? 'page' : undefined}
              aria-label={profileName ? `打开个人主页 · ${profileName}` : '打开个人主页'}
              className="app-region-no-drag flex h-10 min-w-8 items-center gap-2.5 rounded-full text-sm text-app-muted transition-colors hover:text-app-text"
              href={PROFILE_PATH}
              transitionTypes={pathname === PROFILE_PATH ? undefined : ['browse-page']}
            >
              <span className="relative flex size-8 shrink-0 items-center justify-center">
                {displayAvatarUrl ? (
                  <CachedImage alt="个人头像" className="size-full rounded-full object-cover" imageSize={96} src={displayAvatarUrl} />
                ) : (
                  <UserRound />
                )}
              </span>
              <span className="hidden max-w-24 truncate sm:block xl:max-w-32">{profileName}</span>
            </Link>
          </div>
        </header>

        <ViewTransition default="none" update={browsePageTransition}>
          <main ref={pageScrollRef} className="auth-entry-content app-region-no-drag min-h-0 min-w-0 overflow-y-auto px-4 sm:px-9 scrollbar-hide">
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
          '--heatmap-empty': '#dce2ea',
          '--custom-background-overlay': 'rgba(255, 255, 255, 0.88)',
          '--shadow-shell': '0 20px 60px rgba(28, 40, 64, 0.14)',
          '--shadow-panel': '0 6px 22px rgba(28, 40, 64, 0.08)',
          '--shadow-cover': '0 10px 25px rgba(28, 40, 64, 0.18)',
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
          '--heatmap-empty': '#303744',
          '--custom-background-overlay': 'rgba(7, 10, 16, 0.83)',
          '--shadow-shell': '0 28px 80px rgba(0, 0, 0, 0.45)',
          '--shadow-panel': '0 18px 48px rgba(0, 0, 0, 0.28)',
          '--shadow-cover': '0 20px 40px rgba(0, 0, 0, 0.45)',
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
