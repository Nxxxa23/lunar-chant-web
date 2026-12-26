'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ImagePlus, RotateCw, Undo2 } from 'lucide-react'
import type { AvatarCrop } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { AppDialog } from '@/shared/ui/AppDialog'
import { Button } from '@/shared/ui/button'

export const avatarFormats = 'image/jpeg,image/png,image/gif,image/webp,image/avif'
const center: AvatarCrop = { x: .5, y: .5, zoom: 1, rotation: 0 }
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

// x、y是旋转后取景中心在整张图片中的比例，和屏幕尺寸无关。
function frame(image: ImageBitmap, crop: AvatarCrop) {
  const [width, height] = crop.rotation % 180 ? [image.height, image.width] : [image.width, image.height]
  const zoom = clamp(crop.zoom, 1, 5)
  const side = Math.min(width, height) / zoom
  const x = clamp(crop.x, side / width / 2, 1 - side / width / 2)
  const y = clamp(crop.y, side / height / 2, 1 - side / height / 2)
  return { width, height, side, crop: { x, y, zoom, rotation: crop.rotation } }
}

function render(canvas: HTMLCanvasElement, image: ImageBitmap, crop: AvatarCrop) {
  const context = canvas.getContext('2d')!
  const { width, height, side } = frame(image, crop)
  context.resetTransform()
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.translate(canvas.width / 2, canvas.height / 2)
  context.scale(canvas.width / side, canvas.width / side)
  context.translate(width * (.5 - crop.x), height * (.5 - crop.y))
  context.rotate(crop.rotation * Math.PI / 180)
  context.drawImage(image, -image.width / 2, -image.height / 2)
}

export function AvatarEditor({ original, initial, onClose, onSave }: {
  original: File | string
  initial?: AvatarCrop | null
  onClose: () => void
  onSave: (file: File, original: File | string, crop: AvatarCrop) => Promise<void>
}) {
  const [source, setSource] = useState(original)
  const [loaded, setLoaded] = useState<{ source: File | string; bitmap: ImageBitmap } | null>(null)
  const image = loaded?.source === source ? loaded.bitmap : null
  const [position, setPosition] = useState(initial ?? center)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const large = useRef<HTMLCanvasElement>(null)
  const small = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; crop: AvatarCrop } | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    let bitmap: ImageBitmap | undefined
    async function read() {
      const file = typeof source === 'string'
        ? await fetch('/api/v1/me/assets/' + encodeURIComponent(source), { signal: controller.signal }).then((r) => r.blob())
        : source
      if (!avatarFormats.split(',').includes(file.type)) throw new Error()
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      if (controller.signal.aborted) bitmap.close()
      else setLoaded({ source, bitmap })
    }
    void read().catch(() => {
      if (!controller.signal.aborted) setError('无法读取图片，请重新选择有效的图片文件。')
    })
    return () => { controller.abort(); bitmap?.close() }
  }, [source])

  const view = image && frame(image, position)
  const crop = view?.crop ?? center
  useLayoutEffect(() => {
    if (!image) return
    for (const target of [canvas, large, small]) {
      if (target.current) render(target.current, image, crop)
    }
  }, [image, crop])
  useEffect(() => {
    const target = canvas.current
    if (!target || !image || busy) return
    function onWheel(event: WheelEvent) {
      event.preventDefault()
      setPosition((current) => frame(image!, { ...current, zoom: current.zoom - Math.sign(event.deltaY) * .1 }).crop)
    }
    target.addEventListener('wheel', onWheel, { passive: false })
    return () => target.removeEventListener('wheel', onWheel)
  }, [image, busy])

  async function save() {
    if (!canvas.current || busy || !image) return
    setBusy(true)
    setError('')
    try {
      const target = canvas.current
      const blob = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('无法生成头像，请重新选图。')
      await onSave(new File([blob], 'avatar.png', { type: blob.type }), source, crop)
      onClose()
    } catch (reason) {
      setError(getErrorMessage(reason, '头像保存失败，请重试。'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AppDialog title="裁剪头像" onClose={onClose} busy={busy} className="max-w-xl" footer={<>
      <Button className="rounded-full" variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
      <Button className="rounded-full" disabled={!image || busy} onClick={() => void save()}>{busy ? '保存中' : '保存头像'}</Button>
    </>}>
      <fieldset disabled={busy} className="min-w-0">
        {image && view ? <>
          <div className="flex flex-col items-center gap-5 sm:flex-row sm:justify-around">
            <div className="relative aspect-square w-full max-w-[min(20rem,37dvh)] overflow-hidden rounded-app-lg bg-app-panel">
              <canvas ref={canvas} width="512" height="512" role="img" tabIndex={0} aria-label="拖动图片或按方向键调整取景"
                className="size-full cursor-grab touch-none focus-visible:outline-offset-[-3px] active:cursor-grabbing"
                onKeyDown={(event) => {
                  const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
                  const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
                  if (busy || (!dx && !dy)) return
                  event.preventDefault()
                  setPosition(frame(image, { ...crop, x: crop.x - .02 * dx, y: crop.y - .02 * dy }).crop)
                }}
                onPointerDown={(event) => {
                  if (busy || !event.isPrimary) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  drag.current = { x: event.clientX, y: event.clientY, crop }
                }}
                onLostPointerCapture={() => { drag.current = null }}
                onPointerMove={(event) => {
                  const start = drag.current
                  if (busy || !start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
                  const scale = view.side / event.currentTarget.clientWidth
                  setPosition(frame(image, { ...crop, x: start.crop.x - (event.clientX - start.x) * scale / view.width,
                    y: start.crop.y - (event.clientY - start.y) * scale / view.height }).crop)
                }} />
              <div className="pointer-events-none absolute inset-0 rounded-full border border-white/70 shadow-[0_0_0_100vmax_rgba(0,0,0,.56)]" />
            </div>
            <div className="flex items-center gap-5 text-center text-xs text-app-muted sm:flex-col">
              <div><canvas ref={large} aria-label="主页头像预览" className="mx-auto mb-2 size-16 rounded-full sm:size-28" width="224" height="224" />个人主页</div>
              <div><canvas ref={small} aria-label="顶栏头像预览" className="mx-auto mb-2 size-8 rounded-full" width="64" height="64" />顶栏</div>
            </div>
          </div>
          <label className="my-4 flex items-center gap-3 text-sm text-app-muted">缩放
            <input className="min-w-0 flex-1 accent-app-accent" aria-label="头像缩放" type="range" min="1" max="5" step="0.01" value={crop.zoom}
              onChange={(event) => setPosition(frame(image, { ...crop, zoom: Number(event.target.value) }).crop)} />
            <span className="w-12 text-right tabular-nums">{Math.round(crop.zoom * 100)}%</span>
          </label>
        </> : !error ? <p role="status">正在读取图片…</p> : null}
        <div className="flex flex-wrap gap-1 max-[359px]:[&_button]:px-1 max-[359px]:[&_button]:text-xs max-[359px]:[&_svg]:hidden">
          <Button variant="ghost" className="px-2" disabled={!image} onClick={() => setPosition({ ...crop, x: 1 - crop.y, y: crop.x, rotation: (crop.rotation + 90) % 360 })}><RotateCw />旋转90°</Button>
          <Button variant="ghost" className="px-2" disabled={!image} onClick={() => setPosition(center)}><Undo2 />重置</Button>
          <Button variant="ghost" className="px-2" onClick={() => input.current?.click()}><ImagePlus />重新选图</Button>
          <input ref={input} type="file" accept={avatarFormats} hidden aria-label="重新选择头像" onChange={(event) => {
            const next = event.target.files?.[0]
            event.target.value = ''
            if (next) { setSource(next); setError(''); setPosition(center) }
          }} />
        </div>
      </fieldset>
      {error ? <p role="alert" className="mt-2 text-sm">{error}</p> : null}
    </AppDialog>
  )
}
