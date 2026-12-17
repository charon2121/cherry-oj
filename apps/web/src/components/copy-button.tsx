import { Button, Tooltip } from '@heroui/react';
import { Check, Copy } from 'lucide-react';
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
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const token = window.setTimeout(() => setMessage(''), 2200);
    return () => window.clearTimeout(token);
  }, [message]);
  async function copy() {
    if (!navigator.clipboard) {
      setMessage('复制不可用，请手动选择复制');
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setMessage('已复制');
    } catch {
      setMessage('复制失败，请手动选择复制');
    }
  }
  const glyph =
    message === '已复制' ? (
      <Check aria-hidden className="text-success-soft-foreground" />
    ) : (
      <Copy aria-hidden />
    );
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
      {compact ? (
        <Tooltip delay={500}>
          <Button
            aria-label={label}
            variant="ghost"
            isIconOnly
            size="sm"
            onPress={() => void copy()}
          >
            {glyph}
          </Button>
          <Tooltip.Content>{label}</Tooltip.Content>
        </Tooltip>
      ) : (
        <Button variant="ghost" aria-label={label} onPress={() => void copy()}>
          {glyph}复制
        </Button>
      )}
      <span role="status" className={compact ? 'sr-only' : 'text-muted text-xs'}>
        {message}
      </span>
    </span>
  );
}
