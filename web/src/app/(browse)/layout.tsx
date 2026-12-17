import { Suspense, type ReactNode } from 'react'
import { AppLayout } from '../AppLayout'

export default function BrowseLayout({ children }: { children: ReactNode }) {
  return <Suspense><AppLayout>{children}</AppLayout></Suspense>
}
