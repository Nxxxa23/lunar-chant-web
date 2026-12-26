import { useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { useAccountState } from '@/features/auth/useAccountState'
import { Button } from '@/shared/ui/button'

export function CollectionStatus({ title }: { title: '歌单' | '喜欢' }) {
  const { accountDataError, refreshAccount } = useAccountState()
  const [retrying, setRetrying] = useState(false)

  async function retry() {
    setRetrying(true)
    try {
      await refreshAccount()
    } catch {
      // 错误信息由账号状态统一更新，重试后仍保留在列表位置。
    } finally {
      setRetrying(false)
    }
  }

  return (
    <section className="mx-auto w-full max-w-6xl pb-40 pt-4 sm:pt-10">
      <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant {title === '歌单' ? 'Playlists' : 'Favorites'}</p>
      <h2 className="mt-3 text-4xl font-semibold tracking-[-0.04em]">{title}</h2>
      <div className="flex min-h-64 flex-col items-center justify-center gap-4 text-sm text-app-muted">
        {accountDataError && !retrying ? (
          <>
            <p role="alert" className="break-all text-center">{accountDataError}</p>
            <Button variant="subtle" className="rounded-app-pill" onClick={() => void retry()}><RefreshCw />重新加载</Button>
          </>
        ) : (
          <p role="status" className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />正在加载{title}…</p>
        )}
      </div>
    </section>
  )
}
