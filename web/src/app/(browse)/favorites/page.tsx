import { Suspense } from 'react'
import { FavoritesPage } from '@/features/favorites/FavoritesPage'

// 播放器浮层会改变地址栏参数，详情仍需使用歌单路由自己的参数。
export default function Page(props: PageProps<'/favorites'>) {
  return (
    <Suspense fallback={<p className="py-10 text-center text-app-muted" role="status">正在加载歌单…</p>}>
      <PlaylistRoute {...props} />
    </Suspense>
  )
}

async function PlaylistRoute({ searchParams }: PageProps<'/favorites'>) {
  const { id } = await searchParams
  return <FavoritesPage id={(Array.isArray(id) ? id[0] : id) ?? null} />
}
