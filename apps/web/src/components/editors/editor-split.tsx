import { cn } from '@heroui/react';
import { type ReactNode, type Ref, useRef, useState } from 'react';

type Tracks = {
  orientation: 'horizontal' | 'vertical';
  label: string;
  first: ReactNode;
  second: ReactNode;
  defaultRatio?: number;
  min?: number;
  max?: number;
  storageKey?: string;
  layout?: 'split' | 'stack' | 'dock' | 'first' | 'second';
  className?: string;
};
export function useSplitPreference(storageKey: string | undefined, min: number, max: number) {
  const [preference, resize] = useState<number | undefined>(() => {
    try {
      const stored = storageKey && localStorage.getItem(storageKey);
      const value = Number(stored);
      if (stored && value >= min && value <= max) return value;
    } catch {
      /* 偏好不可用时仍可调整。 */
    }
    return undefined;
  });
  function save(value: number | undefined) {
    resize(value);
    if (!storageKey) return;
    try {
      if (value === undefined) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, String(value));
    } catch {
      /* 偏好不可用时仍保留本次调整。 */
    }
  }
  return [preference, save] as const;
}

export function EditorSplit({
  min = 0.25,
  max = 0.75,
  storageKey,
  defaultRatio = 0.5,
  ...props
}: Tracks) {
  const [preference, save] = useSplitPreference(storageKey, min, max);
  return (
    <SplitLayout
      {...props}
      min={min}
      max={max}
      ratio={preference ?? defaultRatio}
      onResize={save}
    />
  );
}

// 保持两侧挂载。只有用户完成调整才通知外层，拖动预览和临时展开不覆盖保存的布局。
export function SplitLayout({
  ref,
  orientation,
  label,
  first,
  second,
  ratio: applied,
  min,
  max,
  onResize,
  layout = 'split',
  className,
}: Omit<Tracks, 'storageKey' | 'defaultRatio' | 'min' | 'max'> & {
  ref?: Ref<HTMLDivElement>;
  min: number;
  max: number;
  ratio: number;
  onResize: (value: number | undefined) => void;
}) {
  const row = orientation === 'horizontal';
  const both = layout === 'split';
  const [drag, setDrag] = useState<number>();
  const pending = useRef<number | undefined>(undefined);
  const ratio = drag ?? applied;
  const clamp = (value: number) => Math.max(min, Math.min(value, max));
  const keys: Record<string, number> = {
    Home: min,
    End: max,
    [row ? 'ArrowLeft' : 'ArrowUp']: ratio - 0.02,
    [row ? 'ArrowRight' : 'ArrowDown']: ratio + 0.02,
  };
  const cell = 'min-w-0 min-h-0 flex flex-col';
  return (
    <div ref={ref} className={cn('flex min-h-0 min-w-0', (!both || !row) && 'flex-col', className)}>
      <div
        hidden={layout === 'second'}
        className={cn(cell, layout === 'first' || layout === 'dock' ? 'flex-1' : 'shrink-0')}
        style={both ? { flexBasis: ratio * 100 + '%' } : undefined}
      >
        {first}
      </div>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- ARIA 可调分隔线使用方向键和指针 */}
      <div
        role="separator"
        hidden={!both}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 可调分隔线需要进入 Tab 顺序
        tabIndex={0}
        aria-label={label}
        aria-orientation={row ? 'vertical' : 'horizontal'}
        aria-valuenow={Math.round(ratio * 100)}
        aria-valuemax={Math.round(max * 100)}
        aria-valuemin={Math.round(min * 100)}
        className={cn(
          'after:bg-muted/40 hover:after:bg-accent focus-visible:after:bg-focus focus-visible:outline-focus relative z-10 shrink-0 touch-none after:absolute after:rounded-full after:transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 motion-reduce:after:transition-none',
          row
            ? 'w-2 cursor-col-resize after:top-1/2 after:left-1/2 after:h-8 after:w-0.5 after:-translate-x-1/2 after:-translate-y-1/2'
            : 'h-2 cursor-row-resize after:top-1/2 after:left-1/2 after:h-0.5 after:w-8 after:-translate-x-1/2 after:-translate-y-1/2',
        )}
        onKeyDown={(e) => {
          const value = keys[e.key];
          if (typeof value === 'number') {
            e.preventDefault();
            onResize(clamp(value));
          }
        }}
        onDoubleClick={() => onResize(undefined)}
        onPointerDown={(e) => {
          if (e.isPrimary && e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const box = e.currentTarget.parentElement?.getBoundingClientRect();
          if (!box || !box.width || !box.height) return;
          const next = clamp(
            row ? (e.clientX - box.x) / box.width : (e.clientY - box.y) / box.height,
          );
          pending.current = next;
          setDrag(next);
        }}
        onPointerCancel={() => {
          pending.current = undefined;
          setDrag(undefined);
        }}
        onLostPointerCapture={() => {
          const value = pending.current;
          pending.current = undefined;
          setDrag(undefined);
          if (value !== undefined && value !== applied && both) onResize(value);
        }}
      />
      <div
        hidden={layout === 'first'}
        className={cn(cell, layout === 'stack' || layout === 'dock' ? 'shrink-0' : 'flex-1')}
      >
        {second}
      </div>
    </div>
  );
}
