import type { Metadata } from 'next'
import './globals.css'
import { AppRuntime } from './AppRuntime'

export const metadata: Metadata = {
  title: 'LunarChant',
  icons: '/icon.png',
}

export default function RootLayout({ children, overlay }: LayoutProps<'/'>) {
  return (
    <html lang="zh-CN">
      <body><AppRuntime overlay={overlay}>{children}</AppRuntime></body>
    </html>
  )
}
