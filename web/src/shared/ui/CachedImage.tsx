import { useState, type ImgHTMLAttributes } from 'react'
import { hasLoadedImage, markImageLoaded, normalizeImageUrl } from '@/shared/lib/imageCache'
import { cn } from '@/shared/lib/utils'

interface CachedImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  imageSize?: number
  src?: string | null
}

export function CachedImage({ imageSize = 200, src, ...props }: CachedImageProps) {
  const normalizedSrc = normalizeImageUrl(src, imageSize)
  return normalizedSrc ? <CachedImageElement key={normalizedSrc} src={normalizedSrc} {...props} /> : null
}

function CachedImageElement({ alt = '', className, decoding = 'async', loading = 'lazy', onLoad, src, ...props }: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  const [isLoaded, setIsLoaded] = useState(() => hasLoadedImage(src))

  return (
    <img
      {...props}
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
