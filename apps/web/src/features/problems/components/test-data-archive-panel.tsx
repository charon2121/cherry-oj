import { Button, cn, Disclosure, Input, ProgressBar, Typography } from '@heroui/react';
import { FileArchive } from 'lucide-react';
import { type DragEvent, type Ref, useRef, useState } from 'react';

import type { AdminProblem } from '@/generated/api';

import { formatBytes } from './problem-workbench-dialogs';

export function TestDataArchivePanel({
  testData,
  chooseRef,
  imported,
  isPublic,
  blockedReason,
  isUploading,
  uploadMessage,
  onUpload,
  onCancelUpload,
}: {
  imported: boolean;
  chooseRef: Ref<HTMLButtonElement>;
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
        'border-border bg-surface-secondary flex min-w-0 flex-col items-center gap-3 rounded-md border border-dashed p-5 text-center',
        dragging && !disabled && 'border-accent bg-default',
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
        <FileArchive className="text-muted size-5" aria-hidden="true" />
        <Typography type="body-sm" weight="medium" className="min-w-0">
          {testData ? '拖入 ZIP 替换测试数据' : '拖入测试数据 ZIP'}
        </Typography>
        <Typography type="body-xs" className="text-foreground/75 min-w-0">
          同名配对，如 <code className="font-mono">01.in</code> 和{' '}
          <code className="font-mono">01.out</code>
        </Typography>
        <Typography type="body-xs" className="text-foreground/75 min-w-0">
          {isPublic || testData
            ? '选择后需确认，确认将替换整份数据。'
            : '选择或拖入文件后立即导入。'}
        </Typography>
        {testData ? (
          <Typography type="body-sm" className="text-foreground/75 min-w-0">
            更换为不同内容后，旧标定将过期。
          </Typography>
        ) : null}
      </div>
      <Button
        ref={chooseRef}
        variant="outline"
        isDisabled={disabled}
        onPress={() => inputRef.current?.click()}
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
          <span className="text-default-foreground font-medium">当前测试数据</span>
          <span className="text-muted">
            {' '}
            · {testData.testcaseCount} 组 · {formatBytes(testData.totalBytes)}
          </span>
          <Disclosure className="mt-1">
            <Disclosure.Heading level={3}>
              <Button slot="trigger" variant="ghost" size="sm">
                数据指纹
                <Disclosure.Indicator />
              </Button>
            </Disclosure.Heading>
            <Disclosure.Content>
              <Disclosure.Body className="text-muted font-mono text-xs wrap-anywhere">
                {testData.digest}
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
        </div>
      ) : null}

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
        <p role="status" className="text-foreground/75 min-w-0 text-sm">
          {blockedReason}
        </p>
      ) : null}
      {isUploading ? (
        <div className="flex min-w-0 items-center gap-3">
          <ProgressBar
            isIndeterminate
            aria-label="测试数据正在上传并检查"
            size="sm"
            className="min-w-0 flex-1"
          >
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
          <Button variant="outline" onPress={onCancelUpload} size="sm">
            取消上传
          </Button>
        </div>
      ) : null}
      {uploadMessage ? (
        <p role="status" aria-live="polite" className="min-w-0 text-sm">
          {uploadMessage}
        </p>
      ) : null}

      {imported ? (
        <Disclosure className="min-w-0">
          <Disclosure.Heading level={3}>
            <Button slot="trigger" variant="ghost" size="sm">
              再次导入 ZIP
              <Disclosure.Indicator />
            </Button>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body>{dropZone}</Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      ) : (
        dropZone
      )}
    </div>
  );
}
