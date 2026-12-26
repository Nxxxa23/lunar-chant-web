import { GeistSans } from 'geist/font/sans'
import Image from 'next/image'
import { ViewTransition, type ReactNode } from 'react'
import styles from '@/features/auth/LoginPage.module.css'

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className={`${styles.screen} ${GeistSans.variable}`}>
      <div aria-hidden="true" className={styles.artwork}>
        <ViewTransition
          name="entry-moon"
          default="none"
          share={{ default: 'none', 'auth-enter': 'auth-entry-moon' }}
          exit={{ default: 'none', 'auth-enter': 'auth-entry-moon' }}
        >
          <Image
            alt=""
            className={styles.moon}
            fetchPriority="high"
            loading="eager"
            height={2560}
            sizes="(max-width: 486px) 125vw, (max-width: 760px) 608px, (max-width: 788px) 512px, (max-width: 1625px) 65vw, 1056px"
            src="/auth-moon.webp"
            width={2560}
          />
        </ViewTransition>
      </div>

      <div className={styles.layout}>
        <ViewTransition
          name="entry-brand"
          default="none"
          share={{ default: 'none', 'auth-enter': 'auth-entry-brand' }}
        >
          <header className={styles.brand}>
            <Image alt="" height={32} src="/auth-mark.png" unoptimized width={32} />
            <span>LunarChant</span>
          </header>
        </ViewTransition>

        {children}

        <footer className={styles.credit}>
          <a href="https://images.nasa.gov/details/as11-44-6665" target="_blank" rel="noreferrer">
            月面影像 · NASA Apollo 11
          </a>
        </footer>
      </div>
    </main>
  )
}
