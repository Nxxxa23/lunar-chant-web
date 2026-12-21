import type { Metadata } from 'next'
import './globals.css'
import { release } from '@/server/release'
import { AppRuntime } from './AppRuntime'

export const metadata: Metadata = {
  title: 'LunarChant',
  icons: '/icon.png',
  other: { 'lunarchant-build-id': release.buildId },
}

export default function RootLayout({ children, overlay }: LayoutProps<'/'>) {
  return (
    <html lang="zh-CN">
      <body><AppRuntime overlay={overlay} buildId={release.buildId}>{children}</AppRuntime></body>
    </html>
  )
}
