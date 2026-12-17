import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { EditorSplit } from '@/components/editors/editor-split';

// 测试环境没有 localStorage，换成内存实现。
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

test('the separator is keyboard adjustable within its bounds and remembers the ratio', () => {
  const { unmount } = render(
    <EditorSplit
      orientation="horizontal"
      label="调整宽度"
      storageKey="split-test"
      first={<p>左</p>}
      second={<p>右</p>}
    />,
  );
  const separator = screen.getByRole('separator', { name: '调整宽度' });
  expect(separator).toHaveAttribute('aria-orientation', 'vertical');
  expect(separator).toHaveAttribute('aria-valuenow', '50');

  fireEvent.keyDown(separator, { key: 'ArrowRight' });
  expect(separator).toHaveAttribute('aria-valuenow', '52');
  fireEvent.keyDown(separator, { key: 'End' });
  expect(separator).toHaveAttribute('aria-valuenow', '75');
  fireEvent.keyDown(separator, { key: 'ArrowRight' });
  expect(separator).toHaveAttribute('aria-valuenow', '75');

  unmount();
  render(
    <EditorSplit
      orientation="horizontal"
      label="调整宽度"
      storageKey="split-test"
      first={<p>左</p>}
      second={<p>右</p>}
    />,
  );
  expect(screen.getByRole('separator', { name: '调整宽度' })).toHaveAttribute(
    'aria-valuenow',
    '75',
  );
});

function workspace(showingResult: boolean) {
  return (
    <EditorSplit
      orientation="vertical"
      label="调整代码与测试区的高度"
      storageKey="split-rows"
      defaultRatio={showingResult ? 0.51 : 0.62}
      min={0.3}
      max={0.85}
      first={<p>代码</p>}
      second={<p>{showingResult ? '运行结果' : '测试输入'}</p>}
    />
  );
}

function dragSeparator(separator: HTMLElement, cancel = false) {
  // jsdom 没有布局或指针捕获，模拟从容器顶部向下拖到 70% 后松手。
  const container = separator.parentElement;
  if (!container) throw new Error('找不到分栏容器');
  container.getBoundingClientRect = () => new DOMRect(0, 100, 600, 500);
  let captured: number | undefined;
  separator.setPointerCapture = (id) => {
    captured = id;
  };
  separator.hasPointerCapture = (id) => captured === id;
  fireEvent.pointerDown(separator, { pointerId: 1, button: 0, isPrimary: true });
  fireEvent.pointerMove(separator, { pointerId: 1, clientY: 450 });
  if (cancel) fireEvent.pointerCancel(separator, { pointerId: 1 });
  captured = undefined;
  fireEvent.lostPointerCapture(separator, { pointerId: 1 });
}

test('clicking the separator or cancelling a drag keeps automatic sizing', () => {
  const { rerender } = render(workspace(false));
  const separator = screen.getByRole('separator');
  fireEvent.lostPointerCapture(separator, { pointerId: 1 });
  expect(localStorage.getItem('split-rows')).toBeNull();
  dragSeparator(separator, true);
  expect(separator).toHaveAttribute('aria-valuenow', '62');
  expect(localStorage.getItem('split-rows')).toBeNull();
  rerender(workspace(true));
  expect(separator).toHaveAttribute('aria-valuenow', '51');
});

test.each([
  { method: 'keyboard', expected: '53' },
  { method: 'drag', expected: '70' },
])(
  'result changes respect a $method resize until double-click resets it',
  ({ method, expected }) => {
    const { rerender, unmount } = render(workspace(false));
    const separator = screen.getByRole('separator');
    expect(separator).toHaveAttribute('aria-valuenow', '62');
    rerender(workspace(true));
    expect(separator).toHaveAttribute('aria-valuenow', '51');
    expect(localStorage.getItem('split-rows')).toBeNull();

    if (method === 'drag') dragSeparator(separator);
    else fireEvent.keyDown(separator, { key: 'ArrowDown' });
    expect(separator).toHaveAttribute('aria-valuenow', expected);
    rerender(workspace(false));
    expect(separator).toHaveAttribute('aria-valuenow', expected);
    unmount();

    const restored = render(workspace(true));
    const saved = screen.getByRole('separator');
    expect(saved).toHaveAttribute('aria-valuenow', expected);
    fireEvent.doubleClick(saved);
    expect(saved).toHaveAttribute('aria-valuenow', '51');
    expect(localStorage.getItem('split-rows')).toBeNull();
    restored.rerender(workspace(false));
    expect(saved).toHaveAttribute('aria-valuenow', '62');
  },
);
