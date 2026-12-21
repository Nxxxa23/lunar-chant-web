'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Minimize2, RefreshCw } from 'lucide-react'
import { requestJson } from '@/shared/api/browser'
import type { ReleaseVersion } from '@/shared/contracts'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/lib/utils'

type State =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available'; version: string }
  | { status: 'error' }

export function UpdateToast({ buildId }: { buildId: string }) {
  const [state, setState] = useState<State>({ status: 'idle' })
  const [isMinimized, setIsMinimized] = useState(false)
  const request = useRef<AbortController | null>(null)

  const check = useCallback(async (showProgress = true) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    if (showProgress) setState({ status: 'checking' })
    try {
      const release = await requestJson<ReleaseVersion>('/app/version', {
        cache: 'no-store', signal: controller.signal,
      })
      if (controller.signal.aborted) return
      setState(release.buildId === buildId ? { status: 'idle' } : { status: 'available', version: release.version })
    } catch {
      if (!controller.signal.aborted) setState({ status: 'error' })
    }
  }, [buildId])

  useEffect(() => {
    const timer = window.setTimeout(() => void check(false), 2600)
    function onFocus() { void check(false) }
    window.addEventListener('focus', onFocus)
    return () => {
      request.current?.abort()
      window.clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [check])

  if (state.status === 'idle') return null
  const isBusy = state.status === 'checking'
  const title = state.status === 'available' ? '发现新版本 ' + state.version : isBusy ? '正在检查更新' : '更新检查失败'
  const description = state.status === 'available' ? '刷新页面后即可使用新版本。' : isBusy ? '正在获取发布信息。' : '请稍后重新检查。'

  if (isMinimized) {
    return (
      <button
        type="button"
        className="app-region-no-drag fixed bottom-8 right-8 z-[360] flex size-14 items-center justify-center rounded-full border border-app-border bg-app-panel-strong text-app-text shadow-app-cover backdrop-blur-app-panel transition duration-200 hover:-translate-y-0.5 hover:bg-app-panel hover:shadow-[0_20px_60px_rgba(0,0,0,0.28)] active:scale-95"
        aria-label="展开更新提示"
        onClick={() => setIsMinimized(false)}
      >
        {isBusy ? <Loader2 className="size-5 animate-spin" /> : <RefreshCw className="size-5" />}
      </button>
    )
  }

  return (
    <aside className="app-region-no-drag fixed bottom-8 right-8 z-[360] w-[340px] max-w-[calc(100vw-4rem)] overflow-hidden rounded-app-3xl border border-app-border bg-app-panel-strong p-5 text-app-text shadow-app-cover backdrop-blur-app-panel transition duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]">
      <div className="pointer-events-none absolute inset-0 bg-app-bg-soft/35" />

      <div className="relative z-10">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-app-2xl bg-player-control-bg text-player-control-text shadow-app-panel transition-transform duration-200">
              {isBusy ? <Loader2 className="size-5 animate-spin" /> : <RefreshCw className="size-5" />}
            </span>
            <div>
              <h3 className="text-base font-semibold tracking-[-0.02em]">{title}</h3>
              <p className="mt-1 text-sm leading-5 text-app-muted">{description}</p>
            </div>
          </div>

          <button
            type="button"
            className="rounded-full p-1.5 text-app-muted transition hover:bg-app-panel hover:text-app-text active:scale-95"
            aria-label="最小化更新提示"
            onClick={() => setIsMinimized(true)}
          >
            <Minimize2 className="size-4" />
          </button>
        </div>

        <div className={cn('mt-5 flex gap-3', isBusy && 'hidden')}>
          {state.status === 'available' ? (
            <Button
              type="button"
              className="flex-1 gap-2 !bg-control-solid-bg !text-control-solid-text shadow-app-panel transition duration-200 hover:!-translate-y-0.5 hover:!bg-control-solid-bg-hover hover:shadow-app-cover active:!translate-y-0 active:scale-[0.98] [&_svg]:stroke-current"
              onClick={() => window.location.reload()}
            >
              <RefreshCw className="size-4" />
              刷新到新版本
            </Button>
          ) : null}

          {state.status === 'error' ? (
            <Button
              type="button"
              variant="ghost"
              className="flex-1 border border-app-border bg-app-panel transition duration-200 hover:-translate-y-0.5 hover:bg-app-panel-strong active:translate-y-0 active:scale-[0.98]"
              onClick={() => void check()}
            >
              重新检查
            </Button>
          ) : null}
        </div>
      </div>
    </aside>
  )
}
