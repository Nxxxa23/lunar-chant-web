import { X, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { playerControlButtonClass } from './playerPanelStyles'

interface PlayerPanelHeaderProps {
  children?: ReactNode
  closeIcon?: LucideIcon
  title: string
  onClose: () => void
}

export function PlayerPanelHeader({ children, closeIcon: CloseIcon = X, title, onClose }: PlayerPanelHeaderProps) {
  return (
    <div className="mb-5 flex items-center justify-between">
      <h3 className="text-lg font-semibold text-player-panel-text">{title}</h3>
      <div className="flex items-center gap-2">
        {children}
        <Button type="button" variant="ghost" size="icon" className={playerControlButtonClass} aria-label="关闭面板" onClick={onClose}>
          <CloseIcon />
        </Button>
      </div>
    </div>
  )
}
