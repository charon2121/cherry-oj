import type { ReactNode } from 'react';

import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { cn } from '@/lib/utils';

export const rowTarget =
  'text-foreground after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:outline-none';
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
            <Item
              render={<li />}
              key={rowKey(row)}
              data-record-row=""
              className={cn(
                'relative min-w-0 flex-nowrap gap-3 rounded-none border-0 py-3',
                rowInteractive &&
                  'hover:bg-muted has-[:focus-visible]:bg-muted hover:[&_.text-muted-foreground]:text-foreground/75 has-[:focus-visible]:[&_.text-muted-foreground]:text-foreground/75',
              )}
            >
              {leading}
              <ItemContent className="min-w-0 gap-0">
                <ItemTitle className="line-clamp-none w-full min-w-0 flex-1">{title}</ItemTitle>
                {id != null && (
                  <ItemDescription className="line-clamp-none truncate font-mono text-xs">
                    {id}
                  </ItemDescription>
                )}
                {meta && (
                  <div className="text-muted-foreground mt-1 flex flex-wrap gap-2 text-xs md:hidden">
                    {meta}
                  </div>
                )}
              </ItemContent>
              {trailing && (
                <ItemActions className="text-muted-foreground hidden text-xs md:flex">
                  {trailing}
                </ItemActions>
              )}
            </Item>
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
      {header && <div className="bg-muted rounded-t-xl px-3">{header}</div>}
      {groups
        ? groups.map((group) => (
            <div key={group.key}>
              <div className="bg-muted flex gap-3 p-3 text-sm">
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
