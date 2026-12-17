'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/shared/lib/utils'
import { APP_NAVIGATION } from './navigation'

const NAV_ITEM_WIDTH = 72

// TopNavigation 渲染顶部中间的胶囊导航。
// 选中态不是每个 NavLink 自己变白，而是由一个独立的白色滑块负责移动。
export function TopNavigation() {
  const pathname = usePathname()

  const activeIndex = APP_NAVIGATION.findIndex((item) => {
    if (item.path === '/') {
      return pathname === '/'
    }

    return pathname === item.path || pathname.startsWith(item.path + '/')
  })

  return (
    <nav className="app-region-no-drag relative z-20 flex items-center rounded-app-pill border border-app-border bg-app-panel p-1 text-sm text-app-muted shadow-app-panel backdrop-blur-app-panel">
      {/* 白色滑块是独立图层，只移动 transform，切换时更丝滑。 */}
      <span
        className={cn(
          'pointer-events-none absolute left-1 top-1 h-9 rounded-app-pill bg-app-text shadow-app-panel transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
          activeIndex < 0 && 'opacity-0',
        )}
        style={{
          width: NAV_ITEM_WIDTH,
          transform: `translateX(${Math.max(activeIndex, 0) * NAV_ITEM_WIDTH}px)`,
        }}
      />

      {APP_NAVIGATION.map((item, index) => (
        <Link
          key={item.id}
          href={item.path}
          aria-current={activeIndex === index ? 'page' : undefined}
          className={
            cn(
              'app-region-no-drag relative z-10 flex h-9 items-center justify-center rounded-app-pill transition-colors',
              index === activeIndex ? 'text-app-bg' : 'text-app-muted hover:text-app-text',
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
