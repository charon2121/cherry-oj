import { useCallback, useRef, useState } from 'react';

import { useSplitPreference } from '@/components/editors/editor-split';

type Mode = 'auto' | 'collapsed' | 'reading' | 'writing' | 'full';
const min = 0.3;
const max = 0.85;

// 以标签、用例栏、输入输出标题和两行正文估算一次可读所需空间，单位为 rem。
// 空间紧张时切换视图，不限制拖动范围，也不把临时阅读布局写回本机。
const readable = 11.5;
const divider = 0.5;
const splitFits = 2 * (readable + divider);

export function useTestPanel(wide: boolean, testsVisible: boolean) {
  const [preference, save] = useSplitPreference('cherry-oj.problem-split.rows', min, max);
  const [height, setHeight] = useState(0);
  const [mode, setMode] = useState<Mode>('auto');
  const [result, setResult] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const update = () => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (node.clientHeight) setHeight(node.clientHeight / rem);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const preferred = preference ?? (result ? 0.51 : 0.62);
  const short = height > 0 && height < splitFits;
  const small = (ratio: number) => height > 0 && height * (1 - ratio) - divider < readable;
  const compact = short || small(preferred);
  const collapsed =
    mode === 'collapsed' ||
    (mode === 'auto' && !result && compact) ||
    (mode === 'writing' && short);
  const full = mode === 'full' || (short && !collapsed);
  const layout = wide
    ? full
      ? 'second'
      : collapsed
        ? 'dock'
        : 'split'
    : testsVisible
      ? 'second'
      : 'first';
  const ratio = compact && !collapsed ? (result ? 0.44 : 0.5) : preferred;

  function onResize(next: number | undefined) {
    save(next);
    if (next !== undefined && small(next)) {
      setMode('collapsed');
      requestAnimationFrame(() => toggle.current?.focus({ preventScroll: true }));
    } else setMode('auto');
  }

  function showCode() {
    if (full) setMode(short ? 'collapsed' : 'reading');
  }

  return {
    split: { ref: measure, min, max, ratio, onResize, layout } as const,
    dock: {
      toggle,
      collapsed,
      full,
      short,
      reveal() {
        setMode((current) => (current === 'full' ? current : 'reading'));
      },
      onToggle() {
        setMode(collapsed ? 'reading' : 'collapsed');
      },
      onMaximize() {
        setMode(full ? 'reading' : 'full');
      },
    },
    // 查看过结果后继续写代码，窗口缩矮时保留编辑器和光标。
    onEditorFocus: () => {
      if (mode === 'reading' || (mode === 'auto' && result)) setMode('writing');
    },
    showCode,
    setResult,
  };
}
