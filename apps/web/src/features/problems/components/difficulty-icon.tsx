import { Chip, type ChipProps, cn } from '@heroui/react';

// 难度同时使用条形数量（1 / 2 / 3 格）与柔和语义色（绿 / 琥珀 / 红）双重编码：
// 既支持快速色彩扫视，又在色觉差异或高对比度模式下依靠形状准确区分。
const levels: Record<
  string,
  { activeBarClass: string; color: NonNullable<ChipProps['color']>; bars: number; label: string }
> = {
  EASY: {
    bars: 1,
    label: '简单',
    activeBarClass: 'bg-success',
    color: 'success',
  },
  MEDIUM: {
    bars: 2,
    label: '中等',
    activeBarClass: 'bg-warning',
    color: 'warning',
  },
  HARD: {
    bars: 3,
    label: '困难',
    activeBarClass: 'bg-danger',
    color: 'danger',
  },
  UNRATED: {
    bars: 0,
    label: '未评级',
    activeBarClass: 'bg-muted',
    color: 'default',
  },
};

const fallbackLevel = {
  bars: 0,
  activeBarClass: 'bg-muted',
  color: 'default' as const,
};

function DifficultyIcon({ difficulty, className }: { difficulty: string; className?: string }) {
  const level = levels[difficulty] ?? { ...fallbackLevel, label: difficulty };
  return (
    <span className={cn('inline-flex items-end gap-0.5', className)} title={level.label}>
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          aria-hidden="true"
          className={cn(
            'w-0.75 rounded-full',
            index === 0 && 'h-1.25',
            index === 1 && 'h-2',
            index === 2 && 'h-2.75',
            index < level.bars ? level.activeBarClass : 'bg-border',
          )}
        />
      ))}
      <span className="sr-only">{level.label}</span>
    </span>
  );
}

function DifficultyBadge({ difficulty, className }: { difficulty: string; className?: string }) {
  const level = levels[difficulty] ?? { ...fallbackLevel, label: difficulty };
  return (
    <Chip size="sm" className={className ?? ''} variant="soft" color={level.color}>
      <span aria-hidden className="inline-flex">
        <DifficultyIcon difficulty={difficulty} />
      </span>
      {level.label}
    </Chip>
  );
}

function difficultyLabel(value: string) {
  return levels[value]?.label ?? value;
}

export { DifficultyBadge, DifficultyIcon, difficultyLabel };
