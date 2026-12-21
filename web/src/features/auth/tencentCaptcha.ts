type TencentResult = { ret: number; ticket?: string; randstr?: string }

declare global {
  interface Window {
    TencentCaptcha?: new (
      appId: string,
      callback: (result: TencentResult) => void,
      options: { type: string; showHeader: boolean },
    ) => { show: () => void; destroy?: () => void }
  }
}

let scriptPromise: Promise<void> | undefined

function loadTencentCaptcha() {
  if (window.TencentCaptcha) return Promise.resolve()
  if (scriptPromise) return scriptPromise

  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://turing.captcha.qcloud.com/TCaptcha.js'
    script.async = true
    const timeout = window.setTimeout(() => {
      fail('腾讯验证码脚本加载超时，请检查网络后重试。')
    }, 12_000)

    function cleanup() {
      window.clearTimeout(timeout)
      script.onload = null
      script.onerror = null
    }

    function fail(message: string) {
      cleanup()
      script.remove()
      reject(new Error(message))
    }

    script.onload = () => {
      if (!window.TencentCaptcha) {
        fail('腾讯验证码脚本已加载，但 SDK 没有挂载到 window。')
        return
      }
      cleanup()
      resolve()
    }
    script.onerror = () => fail('腾讯验证码脚本加载失败。')
    document.head.appendChild(script)
  }).catch((error: unknown) => {
    scriptPromise = undefined
    throw error
  })
  return scriptPromise
}

export async function openTencentCaptcha(appId: string, signal: AbortSignal) {
  await loadTencentCaptcha()
  signal.throwIfAborted()
  const Captcha = window.TencentCaptcha
  if (!Captcha) throw new Error('腾讯验证码 SDK 未加载。')

  return new Promise<{ ticket: string; randstr: string }>((resolve, reject) => {
    const captcha = new Captcha(appId, ({ ret, ticket, randstr }) => {
      signal.removeEventListener('abort', cancel)
      if (ret !== 0) reject(new Error('已取消或未完成腾讯滑块验证。'))
      else if (!ticket || !randstr) reject(new Error('腾讯滑块没有返回有效 ticket，请重新验证。'))
      else resolve({ ticket, randstr })
    }, { type: '', showHeader: false })

    function cancel() {
      reject(signal.reason)
      captcha.destroy?.()
    }

    signal.addEventListener('abort', cancel, { once: true })
    try {
      captcha.show()
    } catch (error) {
      signal.removeEventListener('abort', cancel)
      reject(error)
    }
  })
}
