import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { DiscoveryProvider, MusicProvider } from '@/shared/contracts'
import { discoveryPlatforms, getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { cn } from '@/shared/lib/utils'

const options = ['netease', 'kugou'] as const

type PlatformSelectorProps = {
  label: string
  value: DiscoveryProvider
  change: (next: DiscoveryProvider) => void
  providers?: readonly DiscoveryProvider[]
  compact?: boolean
  onOpen?: () => void
}

export function PlatformSelector({ label, value, change, compact, onOpen, providers = options }: PlatformSelectorProps) {
  if (compact) return <PlatformDropdown label={label} value={value} change={change} onOpen={onOpen} />

  return <PlatformSegments label={label} value={value} providers={providers} change={change} />
}

export function PlatformSegments<T extends MusicProvider | 'all'>({ label, value, providers, change }: {
  label: string
  value: T
  providers: readonly T[]
  change: (next: T) => void
}) {
  const group = useRef<HTMLDivElement>(null)
  const indicator = useRef<HTMLSpanElement>(null)
  const selectedButton = useRef<HTMLButtonElement>(null)
  const previousValue = useRef(value)

  useLayoutEffect(() => {
    const container = group.current
    const pill = indicator.current
    const button = selectedButton.current
    if (!container || !pill || !button) return

    const align = () => {
      pill.style.width = button.offsetWidth + 'px'
      pill.style.transform = 'translateX(' + button.offsetLeft + 'px)'
    }

    pill.toggleAttribute('data-slide', previousValue.current !== value)
    previousValue.current = value
    align()
    const observer = new ResizeObserver(align)
    observer.observe(container)
    observer.observe(button)
    return () => observer.disconnect()
  }, [value])

  return (
    <div ref={group} role="group" aria-label={label} className="relative isolate inline-flex rounded-app-pill border border-app-border bg-app-panel p-1">
      <span ref={indicator} aria-hidden="true"
        className="pointer-events-none absolute left-0 top-1 h-8 rounded-app-pill bg-control-solid-bg shadow-app-panel transition-none duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-safe:data-[slide]:transition-[transform,width]" />
      {providers.map((provider) => (
        <button key={provider} ref={value === provider ? selectedButton : undefined} type="button"
          className={cn(
            'relative z-10 flex h-8 items-center justify-center whitespace-nowrap rounded-app-pill border border-transparent px-3 transition-colors motion-reduce:transition-none',
            value === provider ? 'text-control-solid-text' : 'text-app-muted hover:text-app-text',
          )}
          aria-pressed={value === provider} onClick={() => change(provider)}>
          {provider === 'all' ? '全部' : getMusicProviderLabel(provider)}
        </button>
      ))}
    </div>
  )
}

function PlatformDropdown({ label, value, change, onOpen }: PlatformSelectorProps) {
  const id = useId()
  const container = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<DiscoveryProvider | null>(null)
  const open = active !== null

  useEffect(() => {
    if (!open) return
    function dismiss(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setActive(null)
    }
    window.addEventListener('pointerdown', dismiss)
    return () => window.removeEventListener('pointerdown', dismiss)
  }, [open])

  function show() {
    setActive(value)
    onOpen?.()
  }

  function choose(provider: DiscoveryProvider) {
    setActive(null)
    if (provider !== value) change(provider)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault()
        if (active === null) {
          show()
        } else {
          const step = event.key === 'ArrowDown' ? 1 : -1
          const index = discoveryPlatforms.indexOf(active)
          setActive(discoveryPlatforms[Math.max(0, Math.min(discoveryPlatforms.length - 1, index + step))])
        }
        break
      }
      case 'Home':
      case 'End':
        if (open) {
          event.preventDefault()
          setActive(event.key === 'Home' ? discoveryPlatforms[0] : discoveryPlatforms[discoveryPlatforms.length - 1])
        }
        break
      case 'Enter':
      case ' ':
        if (active !== null) {
          event.preventDefault()
          choose(active)
        }
        break
      case 'Escape':
        if (open) {
          event.preventDefault()
          event.stopPropagation()
          setActive(null)
        }
        break
    }
  }

  return (
    <div ref={container} className="relative flex h-full shrink-0 items-stretch">
      <button type="button" role="combobox" aria-label={label} aria-expanded={open} aria-controls={id}
        aria-describedby={id + '-value'} aria-activedescendant={active === null ? undefined : id + '-' + active}
        className="flex min-w-[4.25rem] cursor-pointer items-center justify-between gap-1 rounded-app-pill px-2 text-xs text-app-text transition-colors hover:bg-app-accent-soft aria-expanded:bg-app-accent-soft"
        onClick={(event) => {
          event.currentTarget.focus()
          if (open) setActive(null)
          else show()
        }}
        onBlur={() => setActive(null)} onKeyDown={handleKeyDown}>
        <span id={id + '-value'}>{getMusicProviderLabel(value)}</span>
        <ChevronDown aria-hidden="true" className={cn('size-3 shrink-0 text-app-muted transition-transform', open && 'rotate-180')} />
      </button>
      <div id={id} role="listbox" aria-label={label} hidden={!open} onMouseDown={(event) => event.preventDefault()}
        className="absolute left-0 top-full z-50 mt-3 w-32 rounded-app-md border border-app-border bg-app-panel-strong p-1 shadow-app-panel">
        {discoveryPlatforms.map((provider) => (
          <div key={provider} id={id + '-' + provider} role="option" aria-selected={provider === value}
            className={cn('flex h-9 cursor-pointer items-center justify-between gap-2 rounded-app-xs px-2 text-sm text-app-text',
              provider === active && 'bg-app-accent-soft')}
            onPointerMove={() => setActive(provider)} onClick={() => choose(provider)}>
            {getMusicProviderLabel(provider)}
            {provider === value && <Check aria-hidden="true" className="size-3.5 shrink-0 text-app-muted" />}
          </div>
        ))}
      </div>
    </div>
  )
}
