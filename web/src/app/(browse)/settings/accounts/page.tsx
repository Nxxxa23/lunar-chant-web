
import { redirect } from 'next/navigation'
import { MUSIC_ACCOUNTS_PATH } from '@/app/navigation'

export default function AccountsRoute() {
  redirect(MUSIC_ACCOUNTS_PATH)
}
