import type { ComponentProps, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type PropertyButtonProps = Omit<ComponentProps<'button'>, 'children'> &
  Readonly<{
    icon?: ReactNode;
    children?: ReactNode;
    /** 还没有值时（例如"添加标签"）用灰字。 */
    muted?: boolean;
  }>;

// 右侧属性卡片内的紧凑动作按钮：圆角矩形轮廓、清晰悬停反馈与键盘焦点指示。
function PropertyButton({
  icon,
  children,
  muted = false,
  className,
  type = 'button',
  ...props
}: PropertyButtonProps) {
  return (
    <Button
      variant="ghost"
      type={type}
      data-slot="property-button"
      className={cn('max-w-full min-w-0 gap-2', muted && 'text-muted-foreground', className)}
      {...props}
    >
      {icon === undefined ? null : (
        <span className="text-muted-foreground inline-flex size-4 items-center justify-center">
          {icon}
        </span>
      )}
      <span className="min-w-0 truncate">{children}</span>
    </Button>
  );
}

export { PropertyButton, type PropertyButtonProps };
