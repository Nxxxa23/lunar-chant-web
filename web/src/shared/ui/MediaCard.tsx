import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'
import { CachedImage } from './CachedImage'

interface MediaCardProps {
  active?: boolean
  children: ReactNode
  fallback?: ReactNode
  className?: string
  coverUrl?: string | null
  overlayClassName?: string
  style?: CSSProperties
}

export function MediaCard({ active = false, children, className, coverUrl, overlayClassName, style, fallback }: MediaCardProps) {
  return (
    <article
      className={cn(
        'relative overflow-hidden rounded-[32px] border border-app-border bg-app-panel-strong shadow-app-panel transition',
        active && 'ring-2 ring-app-border-strong',
        className,
      )}
      style={style}
    >
      {fallback}
      {coverUrl ? <CachedImage src={coverUrl} alt="" imageSize={320} className="absolute inset-0 size-full object-cover" /> : null}
      <div className={cn('absolute inset-0 bg-gradient-to-t from-black/84 via-black/32 to-black/10', overlayClassName)} />
      {children}
    </article>
  )
}
