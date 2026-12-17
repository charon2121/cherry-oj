import type { KeyboardEvent } from 'react';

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
  const list = current.closest('[data-records], table');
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
