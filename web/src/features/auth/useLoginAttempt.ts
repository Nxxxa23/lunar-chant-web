import { accountStore } from './useAccountState'
import { useCallback, useEffect, useRef } from 'react'
import { cancelAuth, startAuth } from './authApi'

type LoginRun = { id: string | null; controller: AbortController }

let startQueue = Promise.resolve()

export function startLogin(run: LoginRun, input: Parameters<typeof startAuth>[0]) {
  const { session } = accountStore.getState()
  const started = startQueue.then(async () => {
    if (run.controller.signal.aborted) return
    const attempt = await startAuth(input, session)
    if (run.controller.signal.aborted) {
      void cancelAuth(attempt.id).catch(() => {})
      return
    }
    run.id = attempt.id
    return attempt
  })
  // The server keeps one attempt per browser. Order starts even if the previous form was closed.
  startQueue = started.then(() => {}, () => {})
  return started
}

export function useLoginAttempt() {
  const runRef = useRef<LoginRun | null>(null)
  const cancel = useCallback(() => {
    const run = runRef.current
    runRef.current = null
    if (!run) return
    run.controller.abort()
    if (run.id) void cancelAuth(run.id).catch(() => {})
  }, [])

  useEffect(() => cancel, [cancel])

  return {
    runRef,
    cancel,
    finish() {
      runRef.current = null
    },
    begin() {
      cancel()
      const run = { id: null, controller: new AbortController() }
      runRef.current = run
      return run
    },
  }
}
