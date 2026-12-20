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
  const [invalidSelection, setInvalidSelection] = useState(false);
  const disabled = blockedReason !== undefined || isUploading;

  function select(files: FileList | null) {
    if (disabled || !files?.length) return;
    const file = files[0];
    if (files.length !== 1 || !file?.name.toLowerCase().endsWith('.zip')) {
      setInvalidSelection(true);
      return;
    }
    setInvalidSelection(false);
    onUpload(file);
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    select(event.dataTransfer.files);
  };

  const dropZone = (
    <section
      aria-label="ZIP 拖放区"
      className={cn(
        'bg-surface text-surface-foreground grid min-w-0 justify-items-center gap-3 rounded-xl border border-dashed px-3 py-6 text-center @xl:py-12',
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
        <span className="bg-accent-soft text-accent-soft-foreground grid size-12 place-items-center rounded-full">
          <FileArchive className="size-6" aria-hidden />
        </span>
        <h3 className="mt-1 text-base font-medium">
          {testData ? '拖入 ZIP 替换全部测试数据' : '拖入测试数据 ZIP'}
        </h3>
        <Typography type="body-sm" color="muted" className="min-w-0">
          同名配对，如 <code className="font-mono">01.in</code> 和{' '}
          <code className="font-mono">01.out</code>
        </Typography>
        <Typography type="body-sm" color="muted" className="min-w-0">
          {isPublic
            ? '核对运行限制后整份导入。'
            : testData
              ? '确认后导入整份数据。'
              : '选择或拖入文件后立即导入。'}
        </Typography>
        {testData && !isPublic ? (
          <Typography type="body-sm" className="text-warning-soft-foreground min-w-0">
            内容变化后需重新设置运行限制。
          </Typography>
        ) : null}
      </div>
      <Button ref={chooseRef} isDisabled={disabled} onPress={() => inputRef.current?.click()}>
        选择 ZIP
      </Button>
      {invalidSelection && (
        <p role="alert" className="text-danger-soft-foreground text-sm">
          请一次仅选择一份 ZIP 文件。
        </p>
      )}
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
          select(event.currentTarget.files);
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
