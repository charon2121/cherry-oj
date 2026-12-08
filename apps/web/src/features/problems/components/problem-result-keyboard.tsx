import type { KeyboardEvent } from 'react';

import { Text } from '@/components/ui/typography';
import { cn } from '@/lib/utils';

function moveResultFocus(event: KeyboardEvent<HTMLAnchorElement>) {
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)
  )
    return;

  const current = event.currentTarget;
  const list = current.closest('[data-slot="data-list"], table');
  if (!list) return;
  const links = [...list.querySelectorAll<HTMLAnchorElement>('a[data-problem-result]')];
  if (links.length < 2) return;
  const index = links.indexOf(current);
  const targetIndex =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? links.length - 1
        : index + (event.key === 'ArrowDown' ? 1 : -1);

  event.preventDefault();
  links[targetIndex]?.focus();
}

export const problemResultKeyboardProps = {
  'aria-keyshortcuts': 'ArrowUp ArrowDown Home End',
  'data-problem-result': '',
  onKeyDown: moveResultFocus,
};

export function ProblemResultKeyboardHint({ className }: { className?: string }) {
  return (
    <Text
      as="span"
      size="xs"
      tone="meta"
      className={cn('hidden items-center gap-1.5 whitespace-nowrap sm:inline-flex', className)}
    >
      <span aria-hidden="true" className="font-mono">
        ↑ ↓
      </span>
      <span className="sr-only">上下方向键</span>
      浏览 · 回车打开
    </Text>
  );
}
