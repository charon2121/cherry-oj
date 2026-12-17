import { cn, Spinner, Typography } from '@heroui/react';
import { Inbox, LockKeyhole, OctagonAlert } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

type Live = 'off' | 'assertive' | 'polite';
function announce(live?: Live) {
  return live === 'assertive'
    ? { role: 'alert', 'aria-live': live }
    : live === 'polite'
      ? { role: 'status', 'aria-live': live }
      : {};
}
const indicators = {
  error: OctagonAlert,
  unauthorized: LockKeyhole,
  empty: Inbox,
  loading: Spinner,
};
type RequestStateProps = Omit<ComponentProps<'div'>, 'title'> & {
  live?: Live;
  retrying?: boolean;
  size?: 'page' | 'panel' | 'inline';
  action?: ReactNode;
  title: ReactNode;
} & (
    | { variant: 'loading'; progressLabel: string }
    | { variant: Exclude<keyof typeof indicators, 'loading'>; progressLabel?: never }
  );
export function RequestState({
  title,
  variant,
  progressLabel,
  retrying,
  children,
  action,
  live,
  className,
  size = 'panel',
  ...rest
}: RequestStateProps) {
  const busy = retrying || variant === 'loading';
  const Icon = busy ? Spinner : indicators[variant];
  return (
    <div
      {...rest}
      className={cn(
        'flex min-w-0 flex-row flex-wrap items-center justify-start gap-3 p-0 text-left',
        size === 'page' ? 'min-h-60 justify-center px-4 py-12' : size === 'inline' ? 'py-2' : 'p-5',
        className,
      )}
    >
      <div
        {...announce(live ?? (busy ? 'polite' : 'off'))}
        className="flex min-w-0 items-start gap-3"
      >
        <span data-slot="async-state" aria-busy={busy || undefined}>
          <Icon
            data-slot="async-state-icon"
            aria-hidden
            className={cn(
              'mt-0.5 size-4',
              busy && 'motion-reduce:animate-none',
              variant === 'error' ? 'text-danger-soft-foreground' : 'text-muted',
            )}
          />
        </span>
        <div className="min-w-0 wrap-anywhere">
          <Typography type="body-sm" weight="medium" render={(props) => <div {...props} />}>
            {title}
          </Typography>
          {progressLabel && <span className="sr-only">{progressLabel}</span>}
          {children != null && (
            <Typography
              type="body-sm"
              color="muted"
              render={(props) => <div {...props} />}
              className="mt-1 select-text"
            >
              {children}
            </Typography>
          )}
        </div>
      </div>
      {action}
    </div>
  );
}
