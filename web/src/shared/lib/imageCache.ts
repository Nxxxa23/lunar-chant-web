const loadedImageUrls = new Set<string>()

// 统一图片 URL，尤其是网易云封面补 param 尺寸，减少同一图片因尺寸参数不同重复加载。
export function normalizeImageUrl(url: string | null | undefined, size = 200) {
  const trimmedUrl = url?.trim()

  if (!trimmedUrl) {
    return null
  }

  if (trimmedUrl.startsWith('data:') || trimmedUrl.startsWith('blob:')) {
    return trimmedUrl
  }

  try {
    const parsedUrl = new URL(trimmedUrl)

    if (isNeteaseImageHost(parsedUrl.hostname) && !parsedUrl.searchParams.has('param')) {
      parsedUrl.searchParams.set('param', `${size}y${size}`)
    }

    return parsedUrl.toString()
  } catch {
    return trimmedUrl
  }
}

export function hasLoadedImage(url: string) {
  return loadedImageUrls.has(url)
}

// 这里只记录“本次 renderer 生命周期内已经加载过”，用于避免路由回来时重复淡入，不等于磁盘缓存。
export function markImageLoaded(url: string) {
  loadedImageUrls.add(url)
}

function isNeteaseImageHost(hostname: string) {
  return hostname.endsWith('music.126.net')
}
