
'use client'

import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useId, useState, ViewTransition, type FormEvent } from 'react'
import { loadRecommendSections, preferredProvider } from '@/features/recommend/recommendStore'
import { ApiError, requestJson } from '@/shared/api/browser'
import type { SessionView } from '@/shared/contracts'
import { Button } from '@/shared/ui/button'
import { authErrorMessage, safeReturnPath } from './loginSessionUtils'
import styles from './LoginPage.module.css'
import { useAccountState } from './useAccountState'

export function LoginPage({ register = false }: { register?: boolean }) {
  const router = useRouter()
  const formId = useId()
  const { session, generation, acceptLogin, refreshAccount, playerData, isHydrated } = useAccountState()
  const [username, setUsername] = useState('')
  const [pending, setPending] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const returnTo = safeReturnPath(useSearchParams().get('next'))
  const title = register ? '注册' : '登录'

  useEffect(() => {
    router.prefetch(returnTo)
  }, [router, returnTo])

  useEffect(() => {
    if (!session.user) return
    if (!submitted) {
      if (!pending) router.replace(returnTo)
      return
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const navigate = () => router.replace(returnTo, reducedMotion ? undefined : { transitionTypes: ['auth-enter'] })
    const provider = preferredProvider(session.accounts, playerData?.uiState.data?.recommendProvider)
    const account = session.accounts.find((item) => item.provider === provider)
    if (returnTo.split(/[?#]/, 1)[0] !== '/' || account?.authorizationStatus !== 'AUTHORIZED') {
      navigate()
      return
    }

    let finished = false
    // 快速响应可在首屏直接显示。较慢的请求继续由推荐页使用。
    const timer = window.setTimeout(finish, reducedMotion ? 0 : 500)
    function finish() {
      if (finished || generation.aborted) return
      finished = true
      window.clearTimeout(timer)
      navigate()
    }
    void loadRecommendSections({ accountId: session.user.id, revision: session.revision }, generation, account).then(finish)
    return () => {
      finished = true
      window.clearTimeout(timer)
    }
  }, [session, generation, pending, submitted, router, returnTo, playerData])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!isHydrated || pending || session.user) return
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') ?? '')
    const invalid = (field: string, message: string) => {
      setErrorMessage(message)
      const input = event.currentTarget.elements.namedItem(field)
      if (input instanceof HTMLInputElement) input.focus()
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_]{3,31}$/.test(username)) {
      return invalid('username', '用户名须为4至32个字母、数字或下划线，首字符须为字母或数字。')
    }
    const length = [...password].length
    if (length < 10 || length > 128) {
      return invalid('password', '密码须为10至128个字符。')
    }
    if (register && password !== form.get('confirmation')) {
      return invalid('confirmation', '两次输入的密码不同。')
    }
    setErrorMessage(null)
    setPending(true)
    try {
      const authenticated = await requestJson<SessionView>(register ? '/auth/register' : '/auth/login', {
        method: 'POST',
        json: register ? { username, password } : { username, password, rememberMe: form.has('rememberMe') },
      })
      setSubmitted(true)
      acceptLogin(authenticated)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'ALREADY_SIGNED_IN') {
        void refreshAccount().catch(() => {})
      }
      setErrorMessage(authErrorMessage(error, `${title}失败，请重试。`))
    } finally {
      setPending(false)
    }
  }

  if (session.user && !submitted && !pending) return null
  const busy = !isHydrated || pending || Boolean(session.user)
  const other = register ? '/login' : '/register'
  return (
    <ViewTransition
      name="auth-card"
      default="none"
      share={{ default: 'none', 'auth-mode': 'auth-mode-card' }}
      exit={{ default: 'none', 'auth-enter': 'auth-entry-form' }}
    >
      <form
        aria-busy={busy}
        aria-labelledby={`${formId}-auth-title`}
        className={styles.card}
        data-entering={session.user ? '' : undefined}
        onInput={() => setErrorMessage(null)}
        onSubmit={submit}
      >
        <span aria-hidden="true" className={styles.reflection} />
        <h1 id={`${formId}-auth-title`} className={styles.title}>{register ? '注册账号' : '登录'}</h1>

        <div className={styles.fields}>
          <div className={styles.field}>
            <label htmlFor={`${formId}-auth-username`}>用户名</label>
            <input
              id={`${formId}-auth-username`}
              aria-describedby={register ? `${formId}-username-rule` : undefined}
              autoCapitalize="none"
              autoComplete="username"
              className={styles.input}
              maxLength={32}
              name="username"
              onChange={(event) => setUsername(event.target.value)}
              required
              spellCheck={false}
              value={username}
            />
            {register && <p id={`${formId}-username-rule`} className={styles.hint}>4至32位，可用字母、数字和下划线，不能以下划线开头。</p>}
          </div>
          <div className={styles.field}>
            <label htmlFor={`${formId}-auth-password`}>密码</label>
            <input
              id={`${formId}-auth-password`}
              aria-describedby={register ? `${formId}-password-rule` : undefined}
              autoComplete={register ? 'new-password' : 'current-password'}
              className={styles.input}
              maxLength={256}
              name="password"
              required
              type="password"
            />
            {register && <p id={`${formId}-password-rule`} className={styles.hint}>10至128个字符</p>}
          </div>
          {register ? (
            <label className={styles.field}>
              确认密码
              <input
                autoComplete="new-password"
                className={styles.input}
                maxLength={256}
                name="confirmation"
                required
                type="password"
              />
            </label>
          ) : null}
          {!register ? (
            <label className={styles.rememberMe}>
              <input disabled={busy} name="rememberMe" type="checkbox" />
              自动登录
            </label>
          ) : null}
        </div>

        {errorMessage ? <p className={styles.error} role="alert">{errorMessage}</p> : null}

        <Button className={styles.submit} disabled={busy} size="lg" type="submit">
          {session.user ? '正在进入…' : pending ? `${title}中…` : title}
          <ArrowRight aria-hidden="true" strokeWidth={1.5} />
        </Button>

        <p className={styles.switchMode}>
          {register ? '已有账号？' : '还没有账号？'}
          <Link
            href={returnTo === '/' ? other : `${other}?next=${encodeURIComponent(returnTo)}`}
            transitionTypes={['auth-mode']}
          >
            {register ? '登录' : '注册'}
          </Link>
        </p>
      </form>
    </ViewTransition>
  )
}
