'use client'

import Link from 'next/link'
import { useSelectedLayoutSegment } from 'next/navigation'
import { useLayoutEffect, useRef } from 'react'
import { cn } from '@/shared/lib/utils'
import { APP_NAVIGATION } from './navigation'

const NAV_ITEM_WIDTH = 72

// TopNavigation 渲染顶部中间的胶囊导航。
// 选中态由独立滑块标记，滑块使用当前主题的实心按钮底色。
export function TopNavigation() {
  const segment = useSelectedLayoutSegment()

  const pathname = segment ? '/' + segment : '/'
  const activeIndex = APP_NAVIGATION.findIndex((item) => item.path === pathname)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const lastIndex = useRef(-1)

  useLayoutEffect(() => {
    const indicator = indicatorRef.current
    if (!indicator) return

    // 离开顶部导航时，停在当前画面上的位置，包括尚未滑完的情况。
    const transform = activeIndex < 0
      ? getComputedStyle(indicator).transform
      : `translateX(${activeIndex * NAV_ITEM_WIDTH}px)`
    indicator.toggleAttribute('data-fade-only', activeIndex < 0 || lastIndex.current < 0)
    indicator.style.transform = transform
    lastIndex.current = activeIndex
  }, [activeIndex])

  return (
    <nav className="auth-entry-nav app-region-no-drag relative z-20 col-span-2 row-start-2 flex justify-self-center lg:col-span-1 lg:row-start-1 lg:col-start-2 items-center rounded-app-pill border border-app-border bg-app-panel p-1 text-sm text-app-muted shadow-app-panel backdrop-blur-app-panel">
      <span
        ref={indicatorRef}
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute left-1 top-1 h-9 rounded-app-pill bg-control-solid-bg shadow-app-panel transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] data-[fade-only]:transition-opacity motion-reduce:duration-0',
          activeIndex < 0 && 'opacity-0',
        )}
        style={{ width: NAV_ITEM_WIDTH }}
      />

      {APP_NAVIGATION.map((item, index) => (
        <Link
          key={item.id}
          href={item.path}
          aria-current={activeIndex === index ? 'page' : undefined}
          transitionTypes={activeIndex === index ? undefined : [
            'browse-page',
            activeIndex < 0 ? 'browse-neutral' : index > activeIndex ? 'browse-forward' : 'browse-backward',
          ]}
          className={
            cn(
              'app-region-no-drag relative z-10 flex h-9 items-center justify-center rounded-app-pill transition-colors motion-reduce:transition-none',
              index === activeIndex ? 'text-control-solid-text' : 'text-app-muted hover:text-app-text',
            )
          }
          style={{ width: NAV_ITEM_WIDTH }}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  )
}
