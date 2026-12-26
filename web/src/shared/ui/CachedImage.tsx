import Image, { type ImageProps } from 'next/image'
import { useState } from 'react'
import { hasLoadedImage, markImageLoaded, normalizeImageUrl } from '@/shared/lib/imageCache'
import { cn } from '@/shared/lib/utils'

interface CachedImageProps extends Omit<ImageProps, 'src' | 'alt' | 'fill' | 'unoptimized'> {
  alt?: string
  imageSize?: number
  src?: string | null
}

export function CachedImage({ imageSize = 200, src, ...props }: CachedImageProps) {
  const normalizedSrc = normalizeImageUrl(src, imageSize)
  return normalizedSrc ? (
    <CachedImageElement key={normalizedSrc} src={normalizedSrc} width={imageSize} height={imageSize} {...props} />
  ) : null
}

function CachedImageElement({ alt = '', className, decoding = 'async', loading = 'lazy', onLoad, src, ...props }: CachedImageProps & { src: string }) {
  const [isLoaded, setIsLoaded] = useState(() => hasLoadedImage(src))

  return (
    // 保留平台封面的尺寸参数，也让本站头像请求携带当前会话。
    <Image
      {...props}
      unoptimized
      className={cn('transition-opacity duration-150', isLoaded ? 'opacity-100' : 'opacity-0', className)}
      decoding={decoding}
      loading={loading}
      alt={alt}
      data-loaded={isLoaded || undefined}
      src={src}
      onLoad={(event) => {
        markImageLoaded(src)
        setIsLoaded(true)
        onLoad?.(event)
      }}
    />
  )
}
