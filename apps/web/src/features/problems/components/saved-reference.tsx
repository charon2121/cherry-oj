import { Button, Spinner } from '@heroui/react';

import type { useSavedReference } from '../hooks/use-saved-reference';

export function SavedReference({ value }: { value: ReturnType<typeof useSavedReference> }) {
  const { read, load } = value;
  if (!read.key) return null;
  if (read.state === 'failed')
    return (
      <div
        className="text-danger-soft-foreground flex flex-wrap items-center gap-2 text-sm"
        role="alert"
      >
        {read.message}
        <Button variant="outline" size="sm" onPress={load}>
          重新读取标程
        </Button>
      </div>
    );
  if (read.state === 'idle')
    return (
      <Button variant="outline" size="sm" onPress={load}>
        载入已保存标程
      </Button>
    );
  return (
    <span role="status" className="text-muted inline-flex items-center gap-2 text-sm">
      {read.state === 'loading' ? (
        <>
          <Spinner size="sm" color="current" />
          正在读取标程…
        </>
      ) : read.state === 'ready' ? (
        '来自已保存标程'
      ) : (
        '尚无标程，可直接填写'
      )}
    </span>
  );
}
