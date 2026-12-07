import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useRef,
  useState,
} from 'react';

import { cn } from '@/lib/utils';

type SplitPaneProps = Readonly<{
  /** horizontal：左右分栏；vertical：上下分栏。 */
  orientation: 'horizontal' | 'vertical';
  first: ReactNode;
  second: ReactNode;
  /** 分隔条的可访问名称，例如"调整题目与代码的宽度"。 */
  label: string;
  /** 第一栏所占比例的默认值（0–1）。 */
  defaultRatio?: number;
  min?: number;
  max?: number;
  /** 记住拖动结果的本机存储键；只是当前浏览器的偏好，读写失败就用默认值。 */
  storageKey?: string;
  /** `line` 为 1px 细分隔线；`island` 为岛式面板间的可拖拽沟槽。 */
  variant?: 'line' | 'island';
  /** `dock` 把第二栏收至内容高度，第一栏填满剩余空间。切换布局时两边保持挂载。 */
  layout?: 'split' | 'stack' | 'dock' | 'first' | 'second';
  className?: string;
}>;

const STEP = 0.02;

function readRatio(key: string | undefined, fallback: number, min: number, max: number) {
  if (key === undefined) return fallback;
  try {
    const stored = Number(localStorage.getItem(key));
    return Number.isFinite(stored) && stored >= min && stored <= max ? stored : fallback;
  } catch {
    return fallback;
  }
}

// 可拖动的双栏布局：分隔条具备完整的 WAI-ARIA window splitter 语义，支持指针拖拽、双击复位与方向键调节。
function SplitPane({
  orientation,
  first,
  second,
  label,
  defaultRatio = 0.5,
  min = 0.25,
  max = 0.75,
  storageKey,
  variant = 'line',
  layout = 'split',
  className,
}: SplitPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(() => readRatio(storageKey, defaultRatio, min, max));
  const [dragging, setDragging] = useState(false);
  const dragRatio = useRef<number | undefined>(undefined);
  const horizontal = orientation === 'horizontal';
  const island = variant === 'island';
  const split = layout === 'split';

  const commit = useCallback(
    (next: number) => {
      const clamped = Math.min(max, Math.max(min, next));
      setRatio(clamped);
      if (storageKey === undefined) return;
      try {
        localStorage.setItem(storageKey, String(clamped));
      } catch {
        /* 只是偏好，存不下也不影响使用。 */
      }
    },
    [max, min, storageKey],
  );

  const ratioAt = (event: PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || (horizontal ? rect.width : rect.height) === 0) return ratio;
    const next = horizontal
      ? (event.clientX - rect.left) / rect.width
      : (event.clientY - rect.top) / rect.height;
    return Math.min(max, Math.max(min, next));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const decrease = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const increase = horizontal ? 'ArrowRight' : 'ArrowDown';
    if (event.key === decrease) commit(ratio - STEP);
    else if (event.key === increase) commit(ratio + STEP);
    else if (event.key === 'Home') commit(min);
    else if (event.key === 'End') commit(max);
    else return;
    event.preventDefault();
  };

  const gutterSize = island ? '0.5rem' : 'var(--ds-hairline)';
  const tracks = `minmax(0, ${ratio}fr) ${gutterSize} minmax(0, ${1 - ratio}fr)`;

  return (
    <div
      ref={containerRef}
      data-slot="split-pane"
      className={cn(
        'min-h-0 min-w-0',
        split ? 'grid' : 'flex flex-col',
        dragging && split && 'select-none',
        className,
      )}
      style={
        split
          ? horizontal
            ? { gridTemplateColumns: tracks }
            : { gridTemplateRows: tracks }
          : undefined
      }
    >
      <div
        className={cn(
          'min-h-0 min-w-0 flex-col',
          layout === 'second' ? 'hidden' : 'flex',
          (layout === 'first' || layout === 'dock') && 'flex-1',
        )}
      >
        {first}
      </div>
      {/* WAI-ARIA 的 window splitter：可聚焦、可用键盘调整的 separator。规则把 separator 当成非交互元素。 */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 见上 */}
      <div
        role="separator"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 见上
        tabIndex={0}
        aria-label={label}
        aria-orientation={horizontal ? 'vertical' : 'horizontal'}
        aria-valuemin={Math.round(min * 100)}
        aria-valuemax={Math.round(max * 100)}
        aria-valuenow={Math.round(ratio * 100)}
        hidden={!split}
        data-dragging={dragging ? '' : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          if (event.button !== 0 || dragRatio.current !== undefined) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRatio.current = ratio;
          setDragging(true);
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const next = ratioAt(event);
          dragRatio.current = next;
          setRatio(next);
        }}
        onLostPointerCapture={() => {
          if (dragRatio.current !== undefined) commit(dragRatio.current);
          dragRatio.current = undefined;
          setDragging(false);
        }}
        onDoubleClick={() => commit(defaultRatio)}
        className={cn(
          'group/split relative z-10 touch-none outline-none',
          !split
            ? 'hidden'
            : island
              ? 'flex items-center justify-center bg-transparent'
              : 'bg-border',
          "after:absolute after:content-['']",
          horizontal
            ? 'cursor-col-resize after:-inset-x-1 after:inset-y-0'
            : 'cursor-row-resize after:inset-x-0 after:-inset-y-1',
        )}
      >
        {island ? (
          <span
            aria-hidden="true"
            className={cn(
              'bg-border-strong group-hover/split:bg-ring group-focus-visible/split:bg-ring group-data-dragging/split:bg-ring duration-fast rounded-full transition-colors motion-reduce:transition-none',
              horizontal ? 'h-8 w-1' : 'h-1 w-8',
            )}
          />
        ) : (
          <span
            aria-hidden="true"
            className={cn(
              'bg-border-strong group-data-dragging/split:bg-ring group-focus-visible/split:bg-ring group-hover/split:bg-ring duration-fast rounded-circle pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 transition-colors motion-reduce:transition-none',
              horizontal ? 'h-8 w-0.5' : 'h-0.5 w-8',
            )}
          />
        )}
      </div>
      <div
        className={cn(
          'min-h-0 min-w-0 flex-col',
          layout === 'first' ? 'hidden' : 'flex',
          layout === 'second' && 'flex-1',
          layout === 'dock' && 'shrink-0',
        )}
      >
        {second}
      </div>
    </div>
  );
}

export { SplitPane, type SplitPaneProps };
