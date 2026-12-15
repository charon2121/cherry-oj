import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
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
      <Check aria-hidden className="text-emerald-700 dark:text-emerald-400" />
    ) : (
      <Copy aria-hidden />
    );
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
      {compact ? (
        <Button
          aria-label={label}
          title={label}
          variant="ghost"
          size="icon"
          onClick={() => void copy()}
        >
          {glyph}
        </Button>
      ) : (
        <Button variant="ghost" aria-label={label} onClick={() => void copy()}>
          {glyph}复制
        </Button>
      )}
      <span role="status" className={compact ? 'sr-only' : 'text-muted-foreground text-xs'}>
        {message}
      </span>
    </span>
  );
}
