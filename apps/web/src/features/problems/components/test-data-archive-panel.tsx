import { FileArchive } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Text } from '@/components/ui/typography';
import type { AdminProblem } from '@/generated/api';
import { cn } from '@/lib/utils';

import { formatBytes } from './problem-workbench-dialogs';

export function TestDataArchivePanel({
  testData,
  blockedReason,
  isUploading,
  uploadMessage,
  onUpload,
  onCancelUpload,
}: {
  testData: AdminProblem['testData'];
  blockedReason: string | undefined;
  isUploading: boolean;
  uploadMessage: string | undefined;
  onUpload: (file: File) => void;
  onCancelUpload: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const disabled = blockedReason !== undefined || isUploading;

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !disabled) onUpload(file);
  };

  return (
    <div className="grid gap-4">
      {testData ? (
        <div className="min-w-0 text-sm">
          <span className="text-fg-2 font-body">当前测试数据</span>
          <span className="text-fg-meta">
            {' '}
            · {testData.testcaseCount} 组 · {formatBytes(testData.totalBytes)}
          </span>
          <details className="text-fg-meta mt-1 text-xs">
            <summary className="cursor-pointer">指纹</summary>
            <span className="font-mono wrap-anywhere">{testData.digest}</span>
          </details>
        </div>
      ) : (
        <Text size="sm" tone="meta">
          还没有测试数据。
        </Text>
      )}

      <input
        ref={inputRef}
        type="file"
        aria-label="测试数据 ZIP"
        accept=".zip,application/zip"
        className="sr-only"
        tabIndex={-1}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onUpload(file);
          event.currentTarget.value = '';
        }}
      />
      {blockedReason ? (
        <Text size="sm" tone="meta" role="status">
          {blockedReason}
        </Text>
      ) : null}
      <section
        aria-label="ZIP 拖放区"
        className={cn(
          'border-border bg-surface-subtle rounded-item flex min-w-0 flex-col items-center gap-3 border border-dashed p-5 text-center',
          dragging && !disabled && 'border-border-strong bg-surface-hover',
        )}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!event.dataTransfer.types.includes('Files')) return;
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (event.dataTransfer.types.includes('Files')) {
            event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
          }
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={handleDrop}
      >
        <div className="grid justify-items-center gap-1.5">
          <FileArchive className="text-fg-muted size-5" aria-hidden="true" />
          <Text size="sm" weight="medium">
            {testData ? '拖入 ZIP 替换测试数据' : '拖入测试数据 ZIP'}
          </Text>
          <Text size="xs" tone="muted">
            例如 <code className="font-mono">01.in</code> 和{' '}
            <code className="font-mono">01.out</code>
          </Text>
          {testData ? (
            <Text size="sm" tone="muted">
              更换为不同内容后，旧标定将过期。
            </Text>
          ) : null}
        </div>
        <Button variant="secondary" disabled={disabled} onClick={() => inputRef.current?.click()}>
          选择 ZIP
        </Button>
      </section>
      {isUploading ? <progress className="w-full" aria-label="测试数据正在上传并检查" /> : null}
      {uploadMessage ? (
        <Text size="sm" role="status" aria-live="polite">
          {uploadMessage}
        </Text>
      ) : null}

      {isUploading ? (
        <DialogFooter>
          <Button variant="secondary" onClick={onCancelUpload}>
            取消上传
          </Button>
        </DialogFooter>
      ) : null}
    </div>
  );
}
