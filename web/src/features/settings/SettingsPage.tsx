'use client'

import { Check, Headphones, ImageIcon, Moon, Palette, RotateCcw, Sun, Upload } from 'lucide-react'
import { useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { normalizeColorInput } from '@/shared/lib/color'
import { Button } from '@/shared/ui/button'
import { ColorPicker } from '@/shared/ui/ColorPicker'
import { uploadAccountAsset } from '@/features/auth/accountPreferenceApi'
import { accountGeneration, getAccountContext, useAccountState } from '@/features/auth/useAccountState'
import { getErrorMessage } from '@/shared/lib/error'
import { useSettingsStore } from './settingsStore'
import { PlaybackQualitySettings } from './PlaybackQualitySettings'

type ColorFieldKey = 'text' | 'muted' | 'accent'

const colorFields: Array<{
  key: ColorFieldKey
  title: string
  description: string
}> = [
  { key: 'text', title: '主文字', description: '页面标题、歌曲名、主要内容文字。' },
  { key: 'muted', title: '次级文字', description: '说明文字、辅助信息、弱提示文字。' },
  { key: 'accent', title: '强调色', description: '喜欢标记、选中项和键盘焦点。' },
]

export function SettingsPage() {
  const { generation, session, isHydrated, isSwitching, playerData } = useAccountState()
  if (!session.user) return null
  return <SettingsForm key={`${session.user?.id}:${session.revision}:${isHydrated && !isSwitching}`}
    enabled={isHydrated && !isSwitching && !generation.aborted && playerData !== null} />
}

function SettingsForm({ enabled }: { enabled: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null)
  const selection = useRef<AbortSignal | null>(null)
  const uploadSequence = useRef(0)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const saveError = useSettingsStore((state) => state.saveError)
  const [activeColorField, setActiveColorField] = useState<ColorFieldKey>('text')
  const appearance = useSettingsStore((state) => state.appearance)
  const setThemeMode = useSettingsStore((state) => state.setThemeMode)
  const setTextColor = useSettingsStore((state) => state.setTextColor)
  const setMutedTextColor = useSettingsStore((state) => state.setMutedTextColor)
  const setAccentColor = useSettingsStore((state) => state.setAccentColor)
  const setGlobalBackground = useSettingsStore((state) => state.setGlobalBackground)
  const resetSettings = useSettingsStore((state) => state.resetSettings)

  function selectBackground() {
    const account = getAccountContext()
    if (!account) return
    selection.current = accountGeneration(account)
    fileInput.current?.click()
  }

  async function handleSelectImageBackground(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    const account = getAccountContext()
    const signal = selection.current
    if (!file || !account || !signal || signal.aborted) return

    const sequence = ++uploadSequence.current
    setUploadError(null)
    try {
      const { assetId } = await uploadAccountAsset(account, 'background', file, signal)
      if (signal.aborted || sequence !== uploadSequence.current) return
      setGlobalBackground({ mode: 'image', assetId, imagePath: null, videoPath: null })
    } catch (error) {
      if (!signal.aborted && sequence === uploadSequence.current) {
        setUploadError(getErrorMessage(error, '背景上传失败，请稍后重试。'))
      }
    }
  }

  function getColorValue(key: ColorFieldKey) {
    if (key === 'text') {
      return appearance.textColor
    }

    if (key === 'muted') {
      return appearance.mutedTextColor
    }

    return appearance.accentColor
  }

  function setColorValue(key: ColorFieldKey, value: string) {
    if (key === 'text') {
      setTextColor(value)
      return
    }

    if (key === 'muted') {
      setMutedTextColor(value)
      return
    }

    setAccentColor(value)
  }

  return (
    <section className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-start pb-40 pt-4 sm:pt-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant Settings</p>
          <h2 className="mt-3 text-4xl font-semibold tracking-[-0.04em]">设置</h2>
        </div>

        <Button type="button" variant="subtle" className="app-region-no-drag rounded-app-pill" disabled={!enabled} onClick={() => { uploadSequence.current++; setUploadError(null); resetSettings() }}>
          <RotateCcw />
          重置设置
        </Button>
      </div>

      {uploadError || saveError ? (
        <p role="alert" className="mt-5 rounded-app-xl border border-app-danger-border bg-app-danger-soft px-4 py-3 text-sm">
          {uploadError || saveError}
        </p>
      ) : null}
      <fieldset disabled={!enabled} className="mt-8 grid min-w-0 gap-5 lg:grid-cols-[0.9fr_1.1fr]">
        <div className="lg:col-span-2">
          <GlassPanel title="播放音质" icon={<Headphones className="size-5" />}>
            <PlaybackQualitySettings />
          </GlassPanel>
        </div>
        <GlassPanel title="应用背景" icon={<Upload className="size-5" />}>
          <div className="grid gap-3 sm:grid-cols-2">
            <BackgroundPickerButton
              icon={<Palette className="size-5" />}
              label="默认背景"
              onClick={() => {
                uploadSequence.current++
                setUploadError(null)
                setGlobalBackground({ mode: 'default', assetId: null, imagePath: null, videoPath: null })
              }}
            />
            <BackgroundPickerButton icon={<ImageIcon className="size-5" />} label="导入图片" onClick={selectBackground} />
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" className="hidden" onChange={(event) => void handleSelectImageBackground(event)} />
          </div>

          <label className="mt-6 block text-sm text-app-muted">
            自定义背景不透明度：{Math.round(appearance.background.opacity * 100)}%
            <input
              className="mt-3 w-full accent-app-accent"
              type="range"
              min="0.1"
              max="1"
              step="0.01"
              value={appearance.background.opacity}
              disabled={appearance.background.mode === 'default'}
              onChange={(event) => setGlobalBackground({ opacity: Number(event.target.value) })}
            />
          </label>

          <label className="mt-5 block text-sm text-app-muted">
            自定义背景模糊度：{appearance.background.blur}px
            <input
              className="mt-3 w-full accent-app-accent"
              type="range"
              min="0"
              max="32"
              step="1"
              value={appearance.background.blur}
              disabled={appearance.background.mode === 'default'}
              onChange={(event) => setGlobalBackground({ blur: Number(event.target.value) })}
            />
          </label>
        </GlassPanel>

        <GlassPanel title="主题模式" icon={appearance.themeMode === 'night' ? <Moon className="size-5" /> : <Sun className="size-5" />}>
          <div className="grid grid-cols-2 gap-3">
            <ThemeButton mode="night" active={appearance.themeMode === 'night'} icon={<Moon />} label="夜间" onClick={() => setThemeMode('night')} />
            <ThemeButton mode="day" active={appearance.themeMode === 'day'} icon={<Sun />} label="白天" onClick={() => setThemeMode('day')} />
          </div>
          <p className="mt-4 text-sm leading-6 text-app-muted">主题适用于浏览页面。全屏播放保留深色背景，歌词颜色可在播放页单独设置。</p>
        </GlassPanel>

        <div className="min-w-0 lg:col-start-2 lg:row-start-2 lg:row-span-2 lg:[&>section]:h-full">
          <GlassPanel title="全局调色板" icon={<Palette className="size-5" />}>
            <UnifiedColorPalette
              activeKey={activeColorField}
              colorValues={{
                text: appearance.textColor,
                muted: appearance.mutedTextColor,
                accent: appearance.accentColor,
              }}
              value={getColorValue(activeColorField)}
              onActiveKeyChange={setActiveColorField}
              onChange={(value) => setColorValue(activeColorField, value)}
            />
          </GlassPanel>
        </div>
      </fieldset>
    </section>
  )
}

function BackgroundPickerButton({ active = false, icon, label, onClick }: { active?: boolean; icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={getBackgroundChoiceClass(active)}
      onClick={onClick}
    >
      {icon}
      {label}
    </button>
  )
}

function getBackgroundChoiceClass(active: boolean) {
  return [
    'flex h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-app-2xl border text-sm shadow-app-panel transition-all duration-200',
    active
      ? 'border-app-border-strong bg-app-panel text-app-text ring-1 ring-app-border-strong'
      : 'border-app-border bg-app-panel-strong text-app-text hover:brightness-105',
  ].join(' ')
}

function GlassPanel({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-app-2xl border border-app-border bg-app-panel p-4 sm:p-6 shadow-app-panel">
      <div className="mb-5 flex items-center gap-3 text-app-text">
        <span className="flex size-10 items-center justify-center rounded-app-xl bg-app-panel-strong">{icon}</span>
        <h3 className="text-lg font-semibold">{title}</h3>
      </div>
      {children}
    </section>
  )
}

function ThemeButton({ mode, active, icon, label, onClick }: { mode: 'day' | 'night'; active: boolean; icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="subtle" aria-pressed={active}
      className={[
        'relative h-20 flex-col rounded-app-2xl border-app-border',
        mode === 'night' ? 'bg-theme-night text-theme-day' : 'bg-theme-day text-theme-night',
        active ? 'ring-2 ring-app-accent ring-offset-2 ring-offset-app-panel-strong' : '',
      ].join(' ')}
      onClick={onClick}
    >
      {active && <Check aria-hidden="true" className="absolute right-3 top-3" />}
      {icon}
      {label}
    </Button>
  )
}

function UnifiedColorPalette({
  activeKey,
  colorValues,
  value,
  onActiveKeyChange,
  onChange,
}: {
  activeKey: ColorFieldKey
  colorValues: Record<ColorFieldKey, string>
  value: string
  onActiveKeyChange: (key: ColorFieldKey) => void
  onChange: (color: string) => void
}) {
  const activeField = colorFields.find((field) => field.key === activeKey) ?? colorFields[0]

  return (
    <div className="rounded-app-xl border border-app-border bg-app-panel-strong p-4">
      <div className="grid gap-2 sm:grid-cols-3">
        {colorFields.map((field) => {
          const isActive = field.key === activeKey

          return (
            <button
              key={field.key}
              type="button"
              className={[
                'rounded-app-2xl border px-4 py-3 text-left transition',
                isActive ? 'border-app-border-strong bg-app-panel text-app-text' : 'border-app-border bg-transparent text-app-muted hover:bg-app-panel hover:text-app-text',
              ].join(' ')}
              onClick={() => onActiveKeyChange(field.key)}
            >
              <span className="block text-sm font-semibold">{field.title}</span>
              <span className="mt-1 block truncate text-xs">{colorValues[field.key].toUpperCase()}</span>
            </button>
          )
        })}
      </div>

      <div className="mt-5 flex items-start justify-between gap-3">
        <div>
          <h4 className="font-semibold text-app-text">{activeField.title}</h4>
          <p className="mt-1 text-xs leading-5 text-app-muted">{activeField.description}</p>
        </div>
        <span className="rounded-app-pill bg-app-panel px-3 py-1 text-xs font-medium text-app-text">{value.toUpperCase()}</span>
      </div>

      <ColorPicker className="mt-4" value={value} onChange={onChange} />

      <label className="mt-4 block text-xs uppercase tracking-[0.22em] text-app-muted">
        HEX
        <input
          className="mt-2 h-12 w-full rounded-app-2xl border border-app-border bg-app-panel px-4 text-sm font-semibold text-app-text outline-none focus:border-app-border-strong focus:outline-none focus:ring-0"
          value={value.toUpperCase()}
          onChange={(event) => {
            const nextColor = normalizeColorInput(event.target.value)

            if (nextColor) {
              onChange(nextColor)
            }
          }}
        />
      </label>
    </div>
  )
}
