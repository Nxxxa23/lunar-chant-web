import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

// cn 是 shadcn/ui 的常用工具函数：
// clsx 负责组合条件 class，tailwind-merge 负责合并冲突的 Tailwind class。
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
