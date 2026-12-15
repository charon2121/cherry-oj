import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';

type Stage = 'basics' | 'languages';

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

// 两个阶段保留各自的阅读位置和编辑器实例，切换时不会清空撤销历史。
export function useWorkbenchStage(languagesId: string) {
  const formRef = useRef<HTMLFormElement>(null);
  const [stage, setStage] = useState<Stage>('basics');
  const positions = useRef<Record<Stage, number>>({ basics: 0, languages: 0 });
  const editors = useRef<Partial<Record<Stage, HTMLElement>>>({});
  const destination = useRef<HTMLElement | null>(null);

  function rememberEditor(target: HTMLElement) {
    if (target.matches('textarea, [role="textbox"]') && formRef.current?.contains(target)) {
      editors.current[stage] = target;
    }
  }

  function openStage(next: Stage, target?: HTMLElement | null) {
    if (next === stage) {
      if (target) focusField(target);
      return;
    }
    positions.current[stage] = formRef.current?.closest('main')?.scrollTop ?? 0;
    destination.current = target ?? null;
    setStage(next);
  }

  function locateField(target: HTMLElement) {
    openStage(target.id === languagesId ? 'languages' : 'basics', target);
  }

  useLayoutEffect(() => {
    const form = formRef.current;
    const viewport = form?.closest('main');
    if (!form || !viewport) return;
    const target = destination.current;
    destination.current = null;
    if (target) {
      focusField(target);
      return;
    }
    viewport.scrollTop = positions.current[stage];
    const previous = editors.current[stage];
    // 用户可能已经滚过上次输入的位置，恢复时不让焦点拉走视口。
    if (previous?.isConnected) {
      const box = previous.getBoundingClientRect();
      const top = form.querySelector('nav')?.getBoundingClientRect().bottom ?? 0;
      if (box.bottom > top && box.top < viewport.getBoundingClientRect().bottom) {
        previous.focus({ preventScroll: true });
        return;
      }
    }
    if (stage === 'languages') document.getElementById(languagesId)?.focus({ preventScroll: true });
  }, [stage, languagesId]);

  return { stage, formRef, openStage, locateField, rememberEditor };
}
