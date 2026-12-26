import { notify } from '@/shared/api/notice'
import type { AccountContext, MusicProvider } from '@/shared/contracts'
import { getPlaybackScope } from './playbackPersistence'

const labels = { netease: '网易云音乐', kugou: '酷狗音乐', qq: 'QQ音乐' }

export function bindingFor(provider?: MusicProvider) {
  return getPlaybackScope()?.bindings.find((item) => item.provider === provider)
}

export function canPlay(provider?: MusicProvider) {
  return bindingFor(provider)?.authorizationStatus === 'AUTHORIZED'
}

export function playbackUnavailable(provider?: MusicProvider, all = false, bound = !!bindingFor(provider)) {
  const target = getPlaybackScope()
  if (!target) return
  if (provider === 'qq' && !all) {
    if (!target.qqAuthorizationAvailable) {
      notify({ tone: 'warning', message: 'QQ音乐暂未开放授权，当前无法播放' })
      return
    }
    notify({
      tone: 'warning', message: '播放QQ音乐需要有效授权',
      action: { label: '查看授权', run: () => {
        if (getPlaybackScope() === target) target.manageAccounts()
      } },
    })
    return
  }
  const name = provider ? labels[provider] : '音乐平台'
  notify({
    tone: 'warning',
    message: all ? '播放列表中没有可播放的歌曲' : bound ? name + '需要重新授权' : '绑定' + name + '后即可播放',
    action: { label: bound ? '重新授权' : '去绑定', run: () => {
      if (getPlaybackScope() === target) target.manageAccounts()
    } },
  })
}

export function playbackRequest(account: AccountContext, provider: MusicProvider) {
  const scope = getPlaybackScope()
  const binding = bindingFor(provider)
  function check() {
    const current = bindingFor(provider)
    if (!scope || scope !== getPlaybackScope() || scope.account.accountId !== account.accountId || scope.account.revision !== account.revision ||
        !binding || current?.authorizationStatus !== 'AUTHORIZED' || current.id !== binding.id || current.credentialVersion !== binding.credentialVersion) {
      throw new DOMException('播放授权已变更', 'AbortError')
    }
  }
  check()
  if (!binding || !scope) throw new DOMException('请先绑定音乐平台', 'AbortError')
  return {
    key: [scope.user.storageKey, account.revision, provider, binding.id, binding.credentialVersion].join(':'),
    headers: { 'X-Platform-Account-Id': binding.id, 'X-Credential-Version': binding.credentialVersion },
    check,
  }
}
