'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, X } from 'lucide-react'
import type { Notice } from '@/shared/contracts'
import { Button } from './button'

interface Entry extends Notice { id: number }

export function NoticeStack() {
  const [items, setItems] = useState<Entry[]>([])
  const remove = useCallback((id: number) => setItems((all) => all.filter((item) => item.id !== id)), [])
  useEffect(() => {
    let serial = 0
    function receive(event: Event) {
      const notice = (event as CustomEvent<Notice>).detail
      const next = { ...notice, id: ++serial }
      setItems((all) => [...all.filter((item) => item.message !== next.message).slice(-2), next])
    }
    window.addEventListener('lunarchant:notice', receive)
    return () => window.removeEventListener('lunarchant:notice', receive)
  }, [])
  return (
    <div aria-label="操作提示" role="region" data-ignore-player-shortcuts="true"
      className="notice-stack pointer-events-none fixed inset-x-3 bottom-[calc(8.75rem+env(safe-area-inset-bottom))] z-[350] flex flex-col items-center gap-2">
      {items.map((item) => <Message key={item.id} item={item} remove={remove} />)}
    </div>
  )
}

function Message({ item, remove }: { item: Entry; remove: (id: number) => void }) {
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const closed = useRef(false)
  const important = item.tone === 'warning' || item.tone === 'error'
  const remaining = useRef(item.action ? 8000 : important ? 5000 : 3000)
  const dismiss = useCallback(() => {
    if (closed.current) return
    closed.current = true
    setLeaving(true)
  }, [])
  useEffect(() => {
    if (leaving) {
      const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180
      const timer = window.setTimeout(() => remove(item.id), delay)
      return () => clearTimeout(timer)
    }
    if (hover || focus) return
    const started = performance.now()
    const timer = window.setTimeout(dismiss, remaining.current)
    return () => {
      clearTimeout(timer)
      remaining.current -= performance.now() - started
    }
  }, [item.id, leaving, focus, hover, dismiss, remove])
  const Icon = important ? CircleAlert : CircleCheck
  return (
    <div role={important ? 'alert' : 'status'} data-leaving={leaving} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocus(false) }}
      className="app-notice pointer-events-auto relative flex w-fit max-w-full items-center gap-3 rounded-app-lg border border-app-border bg-app-panel-strong py-2 pr-11 pl-4 text-sm text-app-text shadow-app-panel sm:max-w-lg">
      <Icon className="size-4 shrink-0 text-app-muted" />
      <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-3">
        <span className="[overflow-wrap:anywhere]">{item.message}</span>
        {item.action && <button className="min-h-9 font-medium text-app-text underline underline-offset-4" onClick={() => {
          if (closed.current) return
          dismiss()
          item.action?.run()
        }}>{item.action.label}</button>}
      </div>
      <Button className="absolute top-2 right-1" size="icon" variant="ghost" aria-label="关闭提示" onClick={dismiss}><X /></Button>
    </div>
  )
}
