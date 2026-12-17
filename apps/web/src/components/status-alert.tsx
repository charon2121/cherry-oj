import { Alert, cn } from '@heroui/react';
import { CircleCheck, Info, OctagonAlert, Sparkles, TriangleAlert } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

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
      status={variant === 'special' ? 'accent' : variant === 'info' ? 'default' : variant}
      className={cn('wrap-anywhere', className)}
    >
      <Alert.Indicator>
        <Icon aria-hidden />
      </Alert.Indicator>
      <Alert.Content className="min-w-0">
        <Alert.Title>
          <span className="sr-only">{statusLabel ?? name}。</span>
          {title}
        </Alert.Title>
        {children && <Alert.Description>{children}</Alert.Description>}
        {action && <div className="mt-2">{action}</div>}
      </Alert.Content>
    </Alert>
  );
}
