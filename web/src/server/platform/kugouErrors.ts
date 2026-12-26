import type { PlatformErrorDetails } from '@/shared/contracts'
import { PlatformError, upstreamFailure } from './request'

// Meanings cross-checked against the client-derived KuGouMusicApi error table.
// https://github.com/MakcRe/KuGouMusicApi/blob/main/docs/ERRORCODES.md
export function kugouFailure(details: PlatformErrorDetails) {
  const { operation, upstreamCode, upstreamStatus, upstreamState } = details
  switch (upstreamCode) {
    case 20014:
      return new PlatformError(429, 'PLATFORM_RATE_LIMITED', '酷狗限制了当前网络的登录频率，请稍后重试。', details)
    case 20015:
    case 30799:
      return new PlatformError(429, 'PLATFORM_RATE_LIMITED', '这个手机号今天的酷狗验证码操作次数已达上限，请明天重试。', details)
    case 30706:
      return new PlatformError(429, 'PLATFORM_RATE_LIMITED', '酷狗登录失败次数已达上限，请明天重试。', details)
    case 20020:
      return new PlatformError(400, 'INVALID_CODE', '酷狗验证码已失效，请重新获取验证码。', details)
    case 20021:
    case 34182:
      return new PlatformError(400, 'INVALID_CODE', upstreamCode === 20021
        ? '酷狗验证码错误，请核对短信里的验证码。' : '酷狗验证码错误或已失效，请重新获取验证码。', details)
    case 20028:
    case 34139:
      return new PlatformError(403, 'PLATFORM_VERIFICATION_REQUIRED', '酷狗要求安全验证或暂时限制了这次操作。请在酷狗音乐客户端检查账号状态后重试。', details)
    case 34105:
      return new PlatformError(403, 'PLATFORM_ACCOUNT_FROZEN', '酷狗账号已冻结，请在酷狗音乐客户端查看处理方式。', details)
    case 34351:
    case 34373:
      return new PlatformError(403, 'PLATFORM_LOGIN_RESTRICTED', '酷狗限制了当前账号登录，请在酷狗音乐客户端查看账号状态。', details)
    case 34175:
      return new PlatformError(409, 'PLATFORM_ACCOUNT_SELECTION_REQUIRED', '这个手机号关联了多个酷狗账号，请在酷狗音乐客户端确认要绑定的账号。', details)
    case 30704:
    case 30705:
      return new PlatformError(502, 'PLATFORM_CONNECT_FAILED', '酷狗报告当前网络环境不佳，请检查网络后稍后重试。', details)
  }

  if (operation === 'kugou-source') {
    if (upstreamCode === 20030) return new PlatformError(403, 'TRACK_PLAY_LIMIT_REACHED', '这首歌的酷狗播放次数已用尽。', details)
    if (upstreamCode === 82007 || upstreamCode === 82011) return new PlatformError(404, 'SOURCE_NOT_FOUND', '酷狗找不到这首歌的音频文件。', details)
    if (upstreamState === 2 || upstreamState === 3) return new PlatformError(403, 'TRACK_ACCESS_RESTRICTED', '酷狗限制了这首歌的音源访问，平台未说明具体的播放条件。', details)
  }

  if (upstreamStatus && upstreamStatus >= 400) return upstreamFailure(upstreamStatus, details)
  return new PlatformError(502, 'UPSTREAM_REQUEST_REJECTED', '酷狗没有完成这次操作，请稍后重试。', details)
}
