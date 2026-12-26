import { Suspense } from 'react'
import { SearchResults } from '@/features/search/SearchResults'

export default function SearchPage(props: PageProps<'/search'>) {
  return (
    <Suspense fallback={<p className="py-10 text-center text-app-muted" role="status">正在加载搜索结果…</p>}>
      <SearchRoute {...props} />
    </Suspense>
  )
}

async function SearchRoute({ searchParams }: PageProps<'/search'>) {
  const { provider, q } = await searchParams
  return <SearchResults provider={Array.isArray(provider) ? provider[0] : provider} query={Array.isArray(q) ? q[0] : q} />
}
