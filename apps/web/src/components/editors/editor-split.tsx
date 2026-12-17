import { cn } from '@heroui/react';
import { type ReactNode, useState } from 'react';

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
// 用同一对容器承载双栏、单栏和收起态，切换视图不重建编辑器或中断请求。
export function EditorSplit({
  orientation,
  label,
  first,
  second,
  defaultRatio = 0.5,
  min = 0.25,
  max = 0.75,
  storageKey,
  layout = 'split',
  className,
}: Tracks) {
  const row = orientation === 'horizontal';
  const both = layout === 'split';
  const [ratio, resize] = useState(() => {
    try {
      const stored = storageKey && localStorage.getItem(storageKey);
      const value = Number(stored);
      if (stored && value >= min && value <= max) return value;
    } catch {
      /* 偏好不可用时仍可调整。 */
    }
    return defaultRatio;
  });
  function set(value: number, persist = true) {
    const next = Math.max(min, Math.min(value, max));
    resize(next);
    if (persist && storageKey)
      try {
        localStorage.setItem(storageKey, String(next));
      } catch {
        /* 本次会话继续使用当前比例。 */
      }
  }
  const keys: Record<string, number> = {
    Home: min,
    End: max,
    [row ? 'ArrowLeft' : 'ArrowUp']: ratio - 0.02,
    [row ? 'ArrowRight' : 'ArrowDown']: ratio + 0.02,
  };
  const cell = 'min-w-0 min-h-0 flex flex-col';
  return (
    <div className={cn('flex min-h-0 min-w-0', (!both || !row) && 'flex-col', className)}>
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
          'bg-surface-secondary hover:bg-border focus-visible:bg-focus after:bg-field relative z-10 shrink-0 touch-none after:absolute after:rounded-full',
          row
            ? 'w-2 cursor-col-resize after:top-1/2 after:left-1/2 after:h-8 after:w-0.5 after:-translate-x-1/2 after:-translate-y-1/2'
            : 'h-2 cursor-row-resize after:top-1/2 after:left-1/2 after:h-0.5 after:w-8 after:-translate-x-1/2 after:-translate-y-1/2',
        )}
        onKeyDown={(e) => {
          const value = keys[e.key];
          if (typeof value === 'number') {
            e.preventDefault();
            set(value);
          }
        }}
        onDoubleClick={() => set(defaultRatio)}
        onPointerDown={(e) => {
          if (e.isPrimary && e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const box = e.currentTarget.parentElement?.getBoundingClientRect();
          if (!box || !box.width || !box.height) return;
          set(row ? (e.clientX - box.x) / box.width : (e.clientY - box.y) / box.height, false);
        }}
        onLostPointerCapture={() => set(ratio)}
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
