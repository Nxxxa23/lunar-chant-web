import { Component, type ErrorInfo, type ReactNode } from 'react'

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
        <section className="max-w-xl rounded-app-card border border-app-border bg-app-surface/82 p-6 shadow-app-panel backdrop-blur-app-panel">
          <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant crashed</p>
          <h1 className="mt-3 text-2xl font-semibold">页面渲染失败</h1>
          <p className="mt-3 text-sm leading-6 text-app-muted">
            应用没有继续黑屏，下面是捕获到的前端错误。把终端里的
            <span className="mx-1 font-mono text-app-text">[lunarchant:react-error]</span>
            日志发出来就能继续精确定位。
          </p>
          <pre className="mt-5 max-h-72 overflow-auto whitespace-pre-wrap rounded-app-panel bg-black/35 p-4 text-xs leading-5 text-white/85">
            {this.state.error.message}
          </pre>
        </section>
      </main>
    )
  }
}
