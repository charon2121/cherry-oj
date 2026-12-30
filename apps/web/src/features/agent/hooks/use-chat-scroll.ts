import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

import type { useMessages } from './use-chat';

function fitComposer(field: HTMLTextAreaElement) {
  field.style.height = 'auto';
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
}

export function useComposerSize(area: RefObject<HTMLTextAreaElement | null>, text: string) {
  useLayoutEffect(() => {
    if (area.current) fitComposer(area.current);
  }, [area, text]);

  useLayoutEffect(() => {
    const field = area.current;
    if (!field) return;
    let width = field.offsetWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      // 只响应排版宽度。输入框自己增高或出现纵向滚动条不能触发重复测量。
      if (field.offsetWidth === width) return;
      width = field.offsetWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitComposer(field));
    });
    observer.observe(field, { box: 'border-box' });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [area]);
}

function messageTop(view: HTMLElement, sequence: number) {
  const item = view.querySelector(`[data-message-sequence="${sequence}"]`);
  if (!item) return;
  return item.getBoundingClientRect().top - view.getBoundingClientRect().top;
}

function atBottom(view: HTMLElement) {
  return view.scrollHeight - view.scrollTop - view.clientHeight < 32;
}

// 历史可以不断向前加载，只测量查找可见行所需的节点。
function firstVisible(rows: NodeListOf<Element>, top: number) {
  let start = 0;
  let end = rows.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (rows[middle]!.getBoundingClientRect().bottom <= top) start = middle + 1;
    else end = middle;
  }
  return rows[start];
}

function readingPosition(view: HTMLElement) {
  const { top, bottom } = view.getBoundingClientRect();
  const message = firstVisible(view.querySelectorAll('[data-message-sequence]'), top);
  if (!message) return;
  const bounds = message.getBoundingClientRect();
  if (bounds.top >= bottom) return;
  // 一条长回复可能跨好几屏。按可见段落定位，避免前文重新换行时读到别处。
  const block =
    bounds.top < top && bounds.height > view.clientHeight
      ? firstVisible(message.querySelectorAll('p, h1, h2, h3, h4, pre, tr'), top)
      : undefined;
  const item = block ?? message;
  return { item, top: item.getBoundingClientRect().top - top, width: view.clientWidth };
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
  const reading = useRef<ReturnType<typeof readingPosition>>(undefined);

  function rememberPosition(view: HTMLElement) {
    pinned.current = atBottom(view);
    reading.current = pinned.current ? undefined : readingPosition(view);
  }

  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view) return;
    const observer = new ResizeObserver(() => {
      const position = reading.current;
      if (pinned.current) {
        view.scrollTop = view.scrollHeight;
      } else if (position && position.width !== view.clientWidth) {
        if (view.contains(position.item)) {
          position.width = view.clientWidth;
          const top = position.item.getBoundingClientRect().top - view.getBoundingClientRect().top;
          view.scrollTop += top - position.top;
        } else {
          reading.current = readingPosition(view);
        }
        // 展宽后若内容已完整可见，浏览器可能已经夹到末尾，不再发出滚动事件。
        if (atBottom(view)) {
          pinned.current = true;
          reading.current = undefined;
          setReadThrough(undefined);
        }
      }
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
      rememberPosition(view);
    } else if (pinned.current) {
      const incoming = messages.find(
        (message) => message.sequence > previous.current && message.role !== 'USER',
      );
      reveal(view, incoming?.sequence);
      rememberPosition(view);
    }
    previous.current = latest;
  }, [messages, latest, revision, unsent.length, earlier.isPending]);

  function onScroll() {
    const view = scroller.current;
    if (!view) return;
    // 浏览器在内容变短时可能先修正 scrollTop。等待 ResizeObserver 按原位置复位。
    if (reading.current && reading.current.width !== view.clientWidth) return;
    rememberPosition(view);
    const following = pinned.current;
    setReadThrough((last) => (following ? undefined : (last ?? latest)));
  }
  function jump(sequence?: number) {
    const view = scroller.current;
    if (!view) return;
    reveal(view, sequence);
    rememberPosition(view);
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
