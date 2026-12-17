import { Button, Tooltip } from '@heroui/react';
import { Check, Copy, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';

export function CopyButton({
  label = '复制代码',
  value,
  compact = false,
}: {
  label?: string;
  value: string;
  compact?: boolean;
}) {
  const [result, setResult] = useState<'copied' | 'failed' | undefined>();
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const message =
    result === 'copied' ? '已复制' : result === 'failed' ? '复制失败，请手动选择复制' : '';
  useEffect(() => {
    if (!result || (!compact && result === 'failed')) return;
    const token = window.setTimeout(
      () => {
        setResult(undefined);
        setTooltipOpen(false);
      },
      result === 'failed' ? 5000 : 2200,
    );
    return () => window.clearTimeout(token);
  }, [compact, result]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult('copied');
    } catch {
      setResult('failed');
      if (compact) setTooltipOpen(true);
    }
  }
  const glyph =
    result === 'copied' ? (
      <Check aria-hidden className="text-success-soft-foreground" />
    ) : result === 'failed' ? (
      <TriangleAlert aria-hidden className="text-danger-soft-foreground" />
    ) : (
      <Copy aria-hidden />
    );
  return (
    <span className="relative inline-flex min-w-0 flex-wrap items-center gap-1">
      {compact ? (
        <Tooltip delay={500} isOpen={tooltipOpen} onOpenChange={setTooltipOpen}>
          <Button
            aria-label={label}
            variant="ghost"
            isIconOnly
            size="sm"
            onPress={() => void copy()}
          >
            {glyph}
          </Button>
          <Tooltip.Content>{message || label}</Tooltip.Content>
        </Tooltip>
      ) : (
        <Button variant="ghost" aria-label={label} onPress={() => void copy()}>
          {glyph}复制
        </Button>
      )}
      <span
        role="status"
        className={
          compact
            ? 'sr-only'
            : result === 'failed'
              ? 'text-danger-soft-foreground text-sm'
              : 'text-muted text-xs'
        }
      >
        {message}
      </span>
    </span>
  );
}
