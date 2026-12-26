type TencentResult = { ret: number; ticket?: string; randstr?: string; errorCode?: number }

// https://cloud.tencent.com/document/product/1110/36841#errorCode
const captchaErrors: Record<number, string> = {
  1001: '腾讯验证码组件加载失败，请检查网络或浏览器拦截设置后重试。',
  1002: '腾讯验证码弹窗打开超时，请重试。',
  1003: '腾讯验证码组件加载超时，请检查网络后重试。',
  1004: '腾讯验证码组件加载失败，请重试。',
  1005: '腾讯验证码组件运行出错，请重新打开验证。',
  1006: '腾讯未能获取这次验证的配置，请重新获取短信验证码。',
  1007: '腾讯滑块页面加载超时，请检查网络后重试。',
  1008: '腾讯滑块页面加载失败，请检查网络或浏览器拦截设置后重试。',
  1009: '腾讯滑块组件依赖未能加载，请重新打开验证。',
  1010: '腾讯滑块组件加载失败，请重试。',
  1011: '腾讯滑块组件运行出错，请重新打开验证。',
  1012: '腾讯验证码已连续刷新失败，请重新打开验证。',
  1013: '腾讯验证请求连续失败，请检查网络后重试。',
  1085: '腾讯验证超时或未完成，请重新验证。',
}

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
        fail('浏览器未能启动腾讯验证码组件，请刷新页面后重试。')
        return
      }
      cleanup()
      resolve()
    }
    script.onerror = () => fail(captchaErrors[1001])
    document.head.appendChild(script)
  }).catch((error: unknown) => {
    scriptPromise = undefined
    throw error
  })
  return scriptPromise
}

export async function openTencentCaptcha(appId: string, signal: AbortSignal, beforeShow: () => void) {
  await loadTencentCaptcha()
  signal.throwIfAborted()
  const Captcha = window.TencentCaptcha
  if (!Captcha) throw new Error('腾讯验证码 SDK 未加载。')

  return new Promise<{ ticket: string; randstr: string }>((resolve, reject) => {
    const captcha = new Captcha(appId, ({ ret, ticket, randstr, errorCode }) => {
      signal.removeEventListener('abort', cancel)
      if (ret === 2) reject(new Error('已关闭腾讯滑块，请重新打开验证。'))
      else if (errorCode) reject(new Error(captchaErrors[errorCode] ?? ('腾讯验证未完成，请重试。（腾讯错误码 ' + errorCode + '）')))
      else if (ret !== 0) reject(new Error('腾讯滑块未完成验证，请重新打开验证。'))
      else if (!ticket || !randstr) reject(new Error('腾讯未返回完整的验证结果，请重新验证。'))
      else resolve({ ticket, randstr })
    }, { type: '', showHeader: false })

    function cancel() {
      reject(signal.reason)
      captcha.destroy?.()
    }

    signal.addEventListener('abort', cancel, { once: true })
    try {
      beforeShow()
      captcha.show()
    } catch (error) {
      signal.removeEventListener('abort', cancel)
      reject(error)
    }
  })
}
