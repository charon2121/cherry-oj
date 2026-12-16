import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';

export type WorkbenchStage = 'basics' | 'languages' | 'test-data' | 'calibration' | 'publish';

function focusField(target: HTMLElement, alignment: ScrollLogicalPosition = 'start') {
  if (!target.isConnected) return;
  target.focus({ preventScroll: true });
  const block =
    target.closest('[data-slot="rich-markdown-editor"], [data-slot="code-block-editor"]') ?? target;
  block.scrollIntoView({ block: alignment });
}

// 只遍历基础信息的正文输入区，保留普通 Enter、Tab 和弹窗编辑器各自的原生行为。
export function moveBetweenFields(event: KeyboardEvent<HTMLFormElement>) {
  if (
    event.key !== 'Enter' ||
    !(event.metaKey || event.ctrlKey) ||
    event.altKey ||
    event.nativeEvent.isComposing ||
    event.nativeEvent.keyCode === 229 ||
    !(event.target instanceof HTMLElement) ||
    !event.currentTarget.contains(event.target)
  )
    return;
  const target = event.target;
  const fields = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      '[data-basic-fields] :is(textarea, [role="textbox"], [data-add-sample]):not(:disabled)',
    ),
  );
  const index = fields.findIndex((field) => field.contains(target));
  if (index < 0) return;
  const next = fields[index + (event.shiftKey ? -1 : 1)];
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) focusField(next, 'nearest');
}

// URL 决定分区，阅读位置和焦点只在本次题目编辑会话内恢复。
export function useWorkbenchStage(
  stage: WorkbenchStage,
  languagesId: string,
  onChange: (panel: 'languages' | undefined) => void,
) {
  const formRef = useRef<HTMLFormElement>(null);
  const positions = useRef<Partial<Record<WorkbenchStage, number>>>({});
  const editors = useRef<Partial<Record<WorkbenchStage, HTMLElement>>>({});
  const destination = useRef<HTMLElement | null>(null);

  function rememberEditor(target: HTMLElement) {
    if (target.matches('textarea, [role="textbox"]') && formRef.current?.contains(target)) {
      editors.current[stage] = target;
    }
  }

  function openStage(next: 'basics' | 'languages', target?: HTMLElement | null) {
    if (next === stage) {
      if (target) focusField(target);
      return;
    }
    destination.current = target ?? null;
    onChange(next === 'languages' ? 'languages' : undefined);
  }

  function locateField(target: HTMLElement) {
    openStage(target.id === languagesId ? 'languages' : 'basics', target);
  }

  useLayoutEffect(() => {
    const form = formRef.current;
    const viewport = form?.closest('main');
    if (!form || !viewport) return;
    const savePosition = () => {
      positions.current[stage] = viewport.scrollTop;
    };
    viewport.addEventListener('scroll', savePosition);
    return () => viewport.removeEventListener('scroll', savePosition);
  }, [stage]);

  useLayoutEffect(() => {
    const viewport = formRef.current?.closest('main');
    if (!viewport) return;
    const target = destination.current;
    destination.current = null;
    if (target) {
      focusField(target);
      return;
    }
    viewport.scrollTop = positions.current[stage] ?? 0;
    const selected = viewport.querySelector<HTMLButtonElement>('.studio-index [aria-current]');
    const previous = editors.current[stage];
    // 用户可能已经滚过上次输入的位置，恢复时不让焦点拉走视口。
    if (previous?.isConnected) {
      const box = previous.getBoundingClientRect();
      const top = selected?.closest('nav')?.getBoundingClientRect().bottom ?? 0;
      if (box.bottom > top && box.top < viewport.getBoundingClientRect().bottom) {
        previous.focus({ preventScroll: true });
        return;
      }
    }
    if (stage === 'languages') document.getElementById(languagesId)?.focus({ preventScroll: true });
    else if (
      stage !== 'basics' ||
      (document.activeElement === document.body && positions.current.basics !== undefined)
    )
      selected?.focus({ preventScroll: true });
  }, [stage, languagesId]);

  return { formRef, openStage, locateField, rememberEditor };
}
