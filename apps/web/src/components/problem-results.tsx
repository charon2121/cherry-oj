import { cn } from '@heroui/react';
import type { ReactNode } from 'react';

export const rowTarget =
  'text-foreground after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus focus-visible:outline-none';
type RowContent = {
  title: ReactNode;
  leading?: ReactNode;
  id?: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
};
type ProblemResultsProps<T> = {
  caption: string;
  header?: ReactNode;
  className?: string;
  rows?: readonly T[];
  groups?: readonly { key: string; label: ReactNode; count?: ReactNode; rows: readonly T[] }[];
  rowKey: (row: T) => string;
  renderRow: (row: T) => RowContent;
  rowInteractive?: boolean;
  'aria-busy'?: boolean | undefined;
};
export function ProblemResults<T>({
  rows = [],
  groups,
  header,
  caption,
  rowKey,
  renderRow,
  className,
  rowInteractive,
  ...rest
}: ProblemResultsProps<T>) {
  function list(items: readonly T[]) {
    return (
      <ul className="divide-y">
        {items.map((row) => {
          const { leading, id, title, meta, trailing } = renderRow(row);
          return (
            <li
              key={rowKey(row)}
              data-record-row=""
              className={cn(
                'relative flex min-w-0 items-center gap-3 px-3 py-3',
                rowInteractive &&
                  'hover:bg-surface-secondary has-[:focus-visible]:bg-surface-secondary hover:[&_.text-muted]:text-foreground/75 has-[:focus-visible]:[&_.text-muted]:text-foreground/75',
              )}
            >
              {leading}
              <div className="min-w-0 flex-1">
                <div className="w-full min-w-0 font-medium">{title}</div>
                {id != null && <div className="text-muted truncate font-mono text-xs">{id}</div>}
                {meta && (
                  <div className="text-muted mt-1 flex flex-wrap gap-2 text-xs md:hidden">
                    {meta}
                  </div>
                )}
              </div>
              {trailing && (
                <div className="text-muted hidden items-center gap-2 text-xs md:flex">
                  {trailing}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <section
      aria-label={caption}
      {...rest}
      data-records=""
      className={cn('min-w-0 border-b', className)}
    >
      {header && <div className="bg-surface-secondary rounded-t-xl px-3">{header}</div>}
      {groups
        ? groups.map((group) => (
            <div key={group.key}>
              <div className="bg-surface-secondary flex gap-3 p-3 text-sm">
                <strong>{group.label}</strong>
                <span>{group.count}</span>
              </div>
              {list(group.rows)}
            </div>
          ))
        : list(rows)}
    </section>
  );
}
