import { useLayoutEffect, useRef } from 'react';

import type { StatementContent } from '../components/problem-statement';

// 只滚动右侧预览。scrollIntoView 还会移动外层表单，导致正在输入的光标离开视口。
function revealPart(pane: HTMLElement, field: HTMLElement) {
  const part = field.closest<HTMLElement>('[data-statement-part]')?.dataset.statementPart;
  if (!part) return true;
  const section = pane.querySelector<HTMLElement>(`[data-statement-part="${part}"]`);
  if (!section) return false;
  const bounds = pane.getBoundingClientRect();
  const box = section.getBoundingClientRect();
  if (box.top < bounds.top || box.bottom > bounds.bottom) {
    pane.scrollTop += box.top - bounds.top - 12;
  }
  return true;
}

export function useStatementPreview(data: StatementContent | undefined) {
  const previewRef = useRef<HTMLElement>(null);
  const field = useRef<HTMLElement | null>(null);
  const pending = useRef(false);

  function followField(target: HTMLElement) {
    if (!target.matches('textarea, [role="textbox"]') || !target.closest('[data-basic-fields]'))
      return;
    field.current = target;
    const pane = previewRef.current;
    pending.current = !pane || !revealPart(pane, target);
  }

  useLayoutEffect(() => {
    if (!data) {
      pending.current = true;
      return;
    }
    // 新增样例及空白选填项可能晚于焦点出现在延迟预览中。找到一次后不再打断手动滚动。
    if (pending.current && previewRef.current && field.current?.isConnected) {
      pending.current = !revealPart(previewRef.current, field.current);
    }
  }, [data]);

  return { previewRef, followField };
}
