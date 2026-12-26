import { cva } from 'class-variance-authority'

// buttonVariants 定义 LunarChant 的按钮视觉规则。
// 这是 shadcn Button 的写法，但颜色、圆角和状态都改成项目自己的 token。
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-app-md border border-app-border text-sm font-medium shadow-app-panel backdrop-blur-app-panel transition disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-control-solid-bg text-control-solid-text hover:bg-control-solid-bg-hover',
        subtle: 'bg-app-panel-strong text-app-text hover:brightness-105',
        ghost: 'border-transparent bg-transparent text-app-muted shadow-none backdrop-blur-0 hover:bg-app-panel hover:text-app-text',
        danger: 'bg-app-panel-strong text-app-muted hover:bg-app-danger-soft hover:text-app-text',
        destructive: 'border-transparent bg-app-danger-solid text-white hover:bg-app-danger-solid-hover',
      },
      size: {
        default: 'h-10 px-4 py-2',
        sm: 'h-8 rounded-app-sm px-3 text-xs',
        lg: 'h-12 rounded-app-lg px-6',
        icon: 'h-9 w-9 rounded-app-pill',
        titlebar: 'h-8 w-8 rounded-app-pill',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)
