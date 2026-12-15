import { CircleCheck, Info, OctagonAlert, Sparkles, TriangleAlert } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
const signals = {
  success: [CircleCheck, '成功'],
  warning: [TriangleAlert, '警告'],
  danger: [OctagonAlert, '错误'],
  info: [Info, '信息'],
  special: [Sparkles, '特别提示'],
} as const;
export type Signal = keyof typeof signals;
type Live = 'off' | 'assertive' | 'polite';
function announce(live?: Live) {
  return live === 'assertive'
    ? { role: 'alert', 'aria-live': live }
    : live === 'polite'
      ? { role: 'status', 'aria-live': live }
      : {};
}
type NoteProps = Omit<ComponentProps<'div'>, 'title'> & {
  title: ReactNode;
  action?: ReactNode;
  live?: Live;
  statusLabel?: string;
  variant?: keyof typeof signals;
};
export function StatusAlert({
  title,
  action,
  live,
  statusLabel,
  variant = 'info',
  className,
  children,
  ...props
}: NoteProps) {
  const [Icon, name] = signals[variant];
  return (
    <Alert
      role={undefined}
      {...announce(live)}
      {...props}
      variant={variant === 'danger' ? 'destructive' : 'default'}
      className={cn('wrap-anywhere', className)}
    >
      <Icon aria-hidden />
      <AlertTitle>
        <span className="sr-only">{statusLabel ?? name}。</span>
        {title}
      </AlertTitle>
      {children && <AlertDescription>{children}</AlertDescription>}
      {action && <div className="col-start-2 mt-2">{action}</div>}
    </Alert>
  );
}
