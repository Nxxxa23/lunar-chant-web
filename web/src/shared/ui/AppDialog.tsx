'use client'

import { useEffectEvent, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Button } from './button'

export function AppDialog({ title, children, footer, className, onClose, busy, open = true, suspended = false, onExited }: {
  title: string
  children: ReactNode
  footer?: ReactNode
  className?: string
  busy?: boolean
  onClose: () => void
  open?: boolean
  suspended?: boolean
  onExited?: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const label = useId()
  const notifyExited = useEffectEvent(() => onExited?.())
  useLayoutEffect(() => {
    const dialog = ref.current!
    return () => dialog.close()
  }, [])
  useLayoutEffect(() => {
    const dialog = ref.current!
    if (open && !suspended) {
      dialog.showModal()
      return
    }

    dialog.close()
    if (open) return

    let active = true
    void Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished)).then(() => {
      if (active) notifyExited()
    })
    return () => { active = false }
  }, [open, suspended])
  return (
    <dialog ref={ref} onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} aria-labelledby={label} aria-busy={busy} onCancel={(event) => {
      event.preventDefault()
      if (!busy) onClose()
    }} className={cn('app-dialog m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md flex-col overflow-hidden rounded-app-xl border border-app-border bg-app-panel-strong text-app-text shadow-app-shell open:flex', className)}>
      <div className="flex shrink-0 items-center justify-between gap-4 px-5 pt-4 sm:px-7 sm:pt-6">
        <h3 id={label} className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{title}</h3>
        <Button aria-label="关闭" size="icon" className="shrink-0" variant="ghost" disabled={busy} onClick={onClose}><X /></Button>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">{children}</div>
      {footer ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-5 pb-5 sm:px-7 sm:pb-7">{footer}</div> : null}
    </dialog>
  )
}
