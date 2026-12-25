import { requestJson } from '@/shared/api/browser'
import type { AuthAttempt, AuthFlow, SessionView } from '@/shared/contracts'

const attempts = '/auth/attempts'

export function startAuth(input: { provider: 'netease' | 'kugou'; flow: AuthFlow; phone?: string; targetAccountId?: string }) {
  return requestJson<AuthAttempt>(attempts, { method: 'POST', json: input })
}

export function pollAuth(id: string, signal?: AbortSignal) {
  return requestJson<AuthAttempt>(`${attempts}/${encodeURIComponent(id)}/poll`, { method: 'POST', signal })
}

export function verifyAuth(id: string, code: string) {
  return requestJson<AuthAttempt>(`${attempts}/${encodeURIComponent(id)}/verify`, { method: 'POST', json: { code } })
}

export function submitChallenge(id: string, result: { ticket: string; randstr: string }) {
  return requestJson<AuthAttempt>(`${attempts}/${encodeURIComponent(id)}/challenge`, { method: 'POST', json: { result } })
}

export function cancelAuth(id: string) {
  return requestJson<void>(`${attempts}/${encodeURIComponent(id)}`, { method: 'DELETE', keepalive: true })
}

export function readSession(signal?: AbortSignal) {
  return requestJson<SessionView>('/session', { signal, cache: 'no-store' })
}

export function sessionOptions(session: SessionView) {
  return session.activeAccount
    ? { account: { accountId: session.activeAccount.id, revision: session.revision } }
    : { headers: { 'X-Session-Revision': String(session.revision) } }
}
