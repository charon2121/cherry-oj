import { useLayoutEffect, useRef, useState } from 'react';

import type { useMessages } from './use-chat';

function messageTop(view: HTMLElement, sequence: number) {
  const item = view.querySelector(`[data-message-sequence="${sequence}"]`);
  if (!item) return;
  return item.getBoundingClientRect().top - view.getBoundingClientRect().top;
}

function atBottom(view: HTMLElement) {
  return view.scrollHeight - view.scrollTop - view.clientHeight < 32;
}

/** 短消息跟到底部。整条长回复抵达时，首段必须留在视野中。 */
function reveal(view: HTMLElement, sequence?: number) {
  const top = sequence === undefined ? undefined : messageTop(view, sequence);
  view.scrollTop = top === undefined ? view.scrollHeight : view.scrollTop + top - 12;
}

export function useChatScroll(
  { messages, unsent, earlier }: ReturnType<typeof useMessages>,
  revision: number,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const latest = messages.at(-1)?.sequence ?? 0;
  const previous = useRef(latest);
  const [readThrough, setReadThrough] = useState<number>();
  const firstUnread =
    readThrough === undefined
      ? undefined
      : messages.find((message) => message.sequence > readThrough && message.role !== 'USER');
  const anchor = useRef<{ sequence: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) view.scrollTop = view.scrollHeight;
    });
    observer.observe(view);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view) return;
    if (anchor.current && !earlier.isPending) {
      // 加载历史期间也可能收到消息，按原消息定位，不能使用整页高度差。
      const top = messageTop(view, anchor.current.sequence);
      if (top !== undefined) view.scrollTop += top - anchor.current.top;
      anchor.current = null;
      pinned.current = atBottom(view);
    } else if (pinned.current) {
      const incoming = messages.find(
        (message) => message.sequence > previous.current && message.role !== 'USER',
      );
      reveal(view, incoming?.sequence);
      pinned.current = atBottom(view);
    }
    previous.current = latest;
  }, [messages, latest, revision, unsent.length, earlier.isPending]);

  function onScroll() {
    const view = scroller.current;
    if (!view) return;
    const following = atBottom(view);
    pinned.current = following;
    setReadThrough((last) => (following ? undefined : (last ?? latest)));
  }
  function jump(sequence?: number) {
    const view = scroller.current;
    if (!view) return;
    reveal(view, sequence);
    pinned.current = atBottom(view);
    setReadThrough(pinned.current ? undefined : latest);
  }
  function loadMore() {
    const view = scroller.current;
    const first = messages[0];
    if (!view || !first) return;
    const top = messageTop(view, first.sequence);
    if (top !== undefined) anchor.current = { sequence: first.sequence, top };
    earlier.mutate(first.sequence);
  }
  return { scroller, onScroll, jump, loadMore, away: readThrough !== undefined, firstUnread };
}
