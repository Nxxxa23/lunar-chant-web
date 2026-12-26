import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'

interface AppErrorBoundaryProps {
  children: ReactNode
}

interface AppErrorBoundaryState {
  error: Error | null
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    error: null,
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(
      '[lunarchant:react-error]',
      JSON.stringify({
        message: error.message,
        stack: error.stack,
        componentStack: errorInfo.componentStack,
      }),
    )
  }

  render() {
    if (!this.state.error) {
      return this.props.children
    }

    return (
      <main className="flex min-h-screen items-center justify-center bg-app-bg px-6 text-app-text">
        <section role="alert" className="w-full max-w-xl rounded-app-xl border border-app-border bg-app-panel-strong p-6 shadow-app-panel backdrop-blur-app-panel">
          <h1 className="text-2xl font-semibold">暂时无法显示此页面</h1>
          <p className="mt-3 text-sm leading-6 text-app-muted">
            请重新加载页面。如果问题仍然存在，可以返回推荐页继续听歌。
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button onClick={() => window.location.reload()}>重新加载</Button>
            <form action="/" method="get">
              <Button variant="ghost" type="submit">返回推荐页</Button>
            </form>
          </div>
        </section>
      </main>
    )
  }
}
