import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { playerModeSelectedClass, playerPanelButtonClass } from './playerPanelStyles'

interface PlayerModeButtonProps {
  active: boolean
  icon: ReactNode
  label: string
  onClick: () => void
}

export function PlayerModeButton({ active, icon, label, onClick }: PlayerModeButtonProps) {
  return (
    <Button
      type="button" aria-pressed={active}
      variant="ghost"
      size="sm"
      className={cn('h-10 gap-1 px-1 sm:gap-2 sm:px-3 max-[359px]:[&_svg]:hidden [&_svg]:stroke-current [&_svg]:text-current', active ? playerModeSelectedClass : playerPanelButtonClass)}
      onClick={onClick}
    >
      {icon}
      {label}
    </Button>
  )
}
