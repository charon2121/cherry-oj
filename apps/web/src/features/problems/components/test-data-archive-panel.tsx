import { FileArchive } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { AdminProblem } from '@/generated/api';
import { cn } from '@/lib/utils';

import { formatBytes } from './problem-workbench-dialogs';

export function TestDataArchivePanel({
  testData,
  imported,
  isPublic,
  blockedReason,
  isUploading,
  uploadMessage,
  onUpload,
  onCancelUpload,
}: {
  imported: boolean;
  testData: AdminProblem['testData'];
  isPublic: boolean;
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

  const dropZone = (
    <section
      aria-label="ZIP 拖放区"
      className={cn(
        'border-border bg-muted flex min-w-0 flex-col items-center gap-3 rounded-md border border-dashed p-5 text-center',
        dragging && !disabled && 'border-input bg-accent',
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
        <FileArchive className="text-muted-foreground size-5" aria-hidden="true" />
        <p className="min-w-0 text-sm font-medium">
          {testData ? '拖入 ZIP 替换测试数据' : '拖入测试数据 ZIP'}
        </p>
        <p className="text-muted-foreground min-w-0 text-xs">
          每组须有同名输入和输出，例如 <code className="font-mono">01.in</code> 和{' '}
          <code className="font-mono">01.out</code>
        </p>
        <p className="text-muted-foreground min-w-0 text-xs">
          {isPublic
            ? '选择后需确认，确认将替换整份数据。'
            : testData
              ? '选择或拖入文件后立即替换整份数据。'
              : '选择或拖入文件后立即导入。'}
        </p>
        {testData ? (
          <p className="text-muted-foreground min-w-0 text-sm">更换为不同内容后，旧标定将过期。</p>
        ) : null}
      </div>
      <Button
        variant="outline"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        size="lg"
      >
        选择 ZIP
      </Button>
    </section>
  );
  return (
    <div className="grid gap-4">
      {testData ? (
        <div className="min-w-0 text-sm">
          <span className="text-secondary-foreground font-medium">当前测试数据</span>
          <span className="text-muted-foreground">
            {' '}
            · {testData.testcaseCount} 组 · {formatBytes(testData.totalBytes)}
          </span>
          <details className="text-muted-foreground mt-1 text-xs">
            <summary className="cursor-pointer">指纹</summary>
            <span className="font-mono wrap-anywhere">{testData.digest}</span>
          </details>
        </div>
      ) : (
        <p className="text-muted-foreground min-w-0 text-sm">还没有测试数据。</p>
      )}

      <Input
        ref={inputRef}
        type="file"
        aria-label="测试数据 ZIP"
        accept=".zip,application/zip"
        className="sr-only size-px p-0"
        tabIndex={-1}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onUpload(file);
          event.currentTarget.value = '';
        }}
      />
      {blockedReason ? (
        <p role="status" className="text-muted-foreground min-w-0 text-sm">
          {blockedReason}
        </p>
      ) : null}
      {isUploading ? <progress className="w-full" aria-label="测试数据正在上传并检查" /> : null}
      {uploadMessage ? (
        <p role="status" aria-live="polite" className="min-w-0 text-sm">
          {uploadMessage}
        </p>
      ) : null}

      {imported ? (
        <details>
          <summary className="text-secondary-foreground cursor-pointer text-sm">
            再次导入 ZIP
          </summary>
          <div className="mt-3">{dropZone}</div>
        </details>
      ) : (
        dropZone
      )}
      {isUploading ? (
        <DialogFooter>
          <Button variant="outline" onClick={onCancelUpload} size="lg">
            取消上传
          </Button>
        </DialogFooter>
      ) : null}
    </div>
  );
}
