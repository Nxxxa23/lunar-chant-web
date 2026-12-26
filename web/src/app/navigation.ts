// AppRouteId 是顶部主导航的稳定标识，不直接展示给用户。
// 后面新增一级页面时，先扩展这个 union，再补充 APP_NAVIGATION 配置。
export type AppRouteId = 'recommend' | 'favorites' | 'local'

export interface AppNavigationItem {
  // id 用于 React key、选中状态和以后做权限/排序配置。
  id: AppRouteId
  // label 是顶部胶囊导航里展示给用户看的中文名称。
  label: string
  // path 是 浏览器地址栏中的页面路径。
  path: string
}

// 顶部主导航只放高频内容入口；设置入口放在左上角品牌名旁边。
export const APP_NAVIGATION: AppNavigationItem[] = [
  { id: 'recommend', label: '推荐', path: '/' },
  { id: 'favorites', label: '收藏', path: '/favorites' },
  { id: 'local', label: '音乐', path: '/local' },
]

export const PROFILE_PATH = '/profile'
export const MUSIC_ACCOUNTS_ANCHOR = 'music-accounts'
export const MUSIC_ACCOUNTS_PATH = `${PROFILE_PATH}#${MUSIC_ACCOUNTS_ANCHOR}`
