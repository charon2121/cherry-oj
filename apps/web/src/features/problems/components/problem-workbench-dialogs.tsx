import { CheckCircle2, ChevronRight, FileArchive, RotateCcw, XCircle } from 'lucide-react';
import { type DragEvent, type ReactNode, useRef, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Button } from '@/components/ui/button';
import { CodeBlockEditor } from '@/components/ui/code-block-editor';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/typography';
import { editorSyntax } from '@/features/languages/language';
import type { AdminProblem, PublishCheckItem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

import type { CalibrationLimits } from '../hooks/use-problem-calibration';
import {
  getPublishCheckLanguage,
  getPublishCheckStatus,
  hasLocalLanguageIssue,
  type PublishContentField,
  publishContentLabels,
  type PublishDraftIssues,
  type WorkbenchPublishCheck,
} from '../lib/publish-check-status';

// 工作台中独立于题面撰写的运维动作（替换测试数据、标定、检查与公开）通过对话框承载，保持正文卡片专注编辑。

export function formatBytes(value: number | null): string {
  if (value === null) return '大小未知';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / 1024 / 1024).toFixed(1)} MiB`;
}

function BlockedReason({ children }: { children: ReactNode }) {
  return (
    <Text size="sm" tone="meta" role="status">
      {children}
    </Text>
  );
}

export function TestDataDialog({
  open,
  onOpenChange,
  testData,
  blockedReason,
  isUploading,
  uploadMessage,
  onUpload,
  onCancelUpload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>测试数据</DialogTitle>
          <DialogDescription>
            ZIP 内同名 .in/.out 必须成对，名称以英文字母或数字开头。
          </DialogDescription>
        </DialogHeader>

        {testData ? (
          <div className="min-w-0 text-sm">
            <span className="text-fg-2 font-body">当前测试数据</span>
            <span className="text-fg-meta">
              {' '}
              · {testData.testcaseCount} 组 · {formatBytes(testData.totalBytes)}
            </span>
            <details className="text-fg-meta mt-1 text-xs">
              <summary className="cursor-pointer">摘要</summary>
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
        {blockedReason ? <BlockedReason>{blockedReason}</BlockedReason> : null}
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
      </DialogContent>
    </Dialog>
  );
}

function LimitInput({
  label,
  unit,
  value,
  disabled,
  placeholder,
  onChange,
}: {
  label: string;
  unit: string;
  value: string;
  disabled: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid min-w-0 gap-1.5">
      <span className="text-fg-2 text-sm">
        {label} <span className="text-fg-meta">({unit})</span>
      </span>
      <Input
        inputMode="decimal"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function CalibrationDialog({
  open,
  onOpenChange,
  limits,
  onLimitsChange,
  referenceLabel,
  configuration,
  languageId,
  languageName,
  referenceSource,
  hasReferenceSource,
  onReferenceSourceChange,
  editable,
  blockedReason,
  hasTestData,
  onOpenTestData,
  running,
  resultMessage,
  errorMessage,
  onRun,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  limits: CalibrationLimits;
  onLimitsChange: (limits: CalibrationLimits) => void;
  /** ACM 为"参考程序"；CORE 为"参考核心代码"，服务端会加上前缀并配合驱动代码运行。 */
  referenceLabel: string;
  configuration?: ReactNode;
  /** 题目的语言：参考源码按它高亮，标签里写它的显示名。 */
  languageId: string;
  languageName: string;
  referenceSource: string;
  hasReferenceSource: boolean;
  onReferenceSourceChange: (value: string) => void;
  editable: boolean;
  blockedReason: string | undefined;
  hasTestData: boolean;
  onOpenTestData: () => void;
  running: boolean;
  resultMessage: string | undefined;
  errorMessage: string | undefined;
  onRun: () => void;
}) {
  const showForm = hasTestData || hasReferenceSource || running;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size={showForm ? 'lg' : 'md'}>
        <DialogHeader>
          <DialogTitle>标定</DialogTitle>
          {hasTestData ? null : <DialogDescription>先上传测试数据。</DialogDescription>}
        </DialogHeader>
        {hasTestData && blockedReason ? <BlockedReason>{blockedReason}</BlockedReason> : null}
        {!hasTestData ? (
          <div>
            <Button variant={showForm ? 'secondary' : 'primary'} onClick={onOpenTestData}>
              去上传测试数据
            </Button>
          </div>
        ) : null}
        {showForm ? (
          <>
            {configuration}
            <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
              <LimitInput
                label="CPU 时间"
                unit="秒"
                value={limits.cpuSeconds}
                disabled={!editable}
                onChange={(cpuSeconds) => onLimitsChange({ ...limits, cpuSeconds })}
              />
              <LimitInput
                label="内存"
                unit="MiB"
                value={limits.memoryMib}
                disabled={!editable}
                onChange={(memoryMib) => onLimitsChange({ ...limits, memoryMib })}
              />
              <LimitInput
                label="墙钟时间"
                unit="秒"
                placeholder="可选"
                value={limits.clockSeconds}
                disabled={!editable}
                onChange={(clockSeconds) => onLimitsChange({ ...limits, clockSeconds })}
              />
            </div>
            <div className="grid min-w-0 gap-2">
              <Text size="sm">{referenceLabel}</Text>
              <CodeBlockEditor
                key={languageId}
                mode="code"
                language={editorSyntax(languageId)}
                size="compact"
                value={referenceSource}
                readOnly={!editable}
                aria-label={`${languageName} ${referenceLabel}编辑器`}
                onChange={onReferenceSourceChange}
              />
            </div>
          </>
        ) : null}
        {resultMessage ? (
          <Text size="sm" role="status">
            {resultMessage}
          </Text>
        ) : null}
        {errorMessage ? (
          <Text className="text-danger" size="sm" role="alert">
            {errorMessage}
          </Text>
        ) : null}
        {showForm ? (
          <DialogFooter>
            <Button
              loading={running}
              disabled={blockedReason !== undefined || !referenceSource.trim()}
              onClick={onRun}
            >
              运行{referenceLabel}标定
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const publishCheckActions = new Map<PublishCheckItem['code'], string>([
  ['SAMPLES', '添加样例'],
  ['LANGUAGE', '打开语言配置'],
  ['TEST_DATA', '管理测试数据'],
  ['CALIBRATION', '打开标定'],
  ['ONLINE_JUDGE_NODE', '查看判题节点'],
]);

const waitingCheckLabels: Partial<Record<PublishCheckItem['code'], string>> = {
  LANGUAGE: '语言',
  ONLINE_JUDGE_NODE: '判题节点',
  CALIBRATION: '标定',
};

type ResolvePublishCheck = (
  code: PublishCheckItem['code'],
  target?: PublishContentField | number,
) => void;

function detailedPublishActions(item: PublishCheckItem, draftIssues: PublishDraftIssues) {
  if (item.passed) return [];
  if (item.code === 'CONTENT') {
    return draftIssues.missingFields.map((field) => ({
      label: `填写${publishContentLabels[field]}`,
      target: field,
    }));
  }
  if (item.code === 'SAMPLES') {
    return draftIssues.emptySampleOrdinals.map((ordinal) => ({
      label: `编辑样例 ${ordinal}`,
      target: ordinal,
    }));
  }
  return [];
}

function PublishCheckGroup({
  title,
  checks,
  draftIssues,
  onResolve,
}: {
  title: string;
  checks: PublishCheckItem[];
  draftIssues: PublishDraftIssues;
  onResolve: ResolvePublishCheck;
}) {
  if (checks.length === 0) return null;

  return (
    <div className="grid min-w-0 gap-1">
      <h3 className="text-fg-muted font-heading text-xs">{title}</h3>
      <ul className="grid min-w-0">
        {checks.map((item) => {
          const details = detailedPublishActions(item, draftIssues);
          const action =
            item.passed || details.length || (item.code === 'SAMPLES' && draftIssues.hasSamples)
              ? undefined
              : publishCheckActions.get(item.code);
          return (
            <li key={item.code} className="grid min-w-0 py-1">
              <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 text-sm">
                {item.passed ? (
                  <CheckCircle2 className="text-success size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <XCircle className="text-danger size-4 shrink-0" aria-hidden="true" />
                )}
                <span className={cn('min-w-0 flex-1', item.passed ? 'text-fg-meta' : 'text-fg-2')}>
                  <span className="sr-only">{item.passed ? '已通过。' : '未通过。'}</span>
                  {item.message}
                </span>
                {action ? (
                  <Button size="sm" variant="ghost" onClick={() => onResolve(item.code)}>
                    {action}
                    <ChevronRight aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
              {details.length > 0 ? (
                <ul className="grid justify-items-start gap-0.5 pl-4">
                  {details.map(({ label, target }) => (
                    <li key={target}>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onResolve(item.code, target)}
                      >
                        {label}
                        <ChevronRight aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function PublishDialog({
  open,
  onOpenChange,
  onCloseComplete,
  check,
  draftIssues,
  codeMode,
  languages,
  checkPending,
  checkFetching,
  checkError,
  onRecheck,
  isPublic,
  blockedReason,
  acting,
  actionError,
  onPublish,
  onUnpublish,
  onResolve,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseComplete: () => void;
  check: WorkbenchPublishCheck | undefined;
  draftIssues: PublishDraftIssues;
  codeMode: AdminProblem['codeMode'];
  languages: AdminProblem['allowedLanguages'];
  checkPending: boolean;
  checkFetching: boolean;
  checkError: string | undefined;
  onRecheck: () => void;
  isPublic: boolean;
  blockedReason: string | undefined;
  acting: boolean;
  actionError: string | undefined;
  onPublish: () => void;
  onUnpublish: () => void;
  onResolve: ResolvePublishCheck;
}) {
  const waitsForTestData =
    check?.checks.some((item) => item.code === 'TEST_DATA' && !item.passed) ?? false;
  const candidate = check && getPublishCheckLanguage(check, languages);
  const languageIssue = hasLocalLanguageIssue(codeMode, candidate);
  const groups: Record<ReturnType<typeof getPublishCheckStatus>, PublishCheckItem[]> = {
    failed: [],
    waiting: [],
    passed: [],
  };
  for (const item of check?.checks ?? []) {
    const status = getPublishCheckStatus(item, waitsForTestData, languageIssue);
    groups[status].push(item);
  }
  const languageRows = (check?.languages ?? []).map((language) => {
    const settings = languages.find((item) => item.id === language.languageId);
    const hasIssue = hasLocalLanguageIssue(codeMode, settings);
    const failures = language.checks.filter(
      (item) => getPublishCheckStatus(item, waitsForTestData, hasIssue) === 'failed',
    );
    const waits =
      !language.ready &&
      failures.length === 0 &&
      language.checks.some(
        (item) => getPublishCheckStatus(item, waitsForTestData, hasIssue) === 'waiting',
      );
    const status = language.ready ? '可作答' : waits ? '待检查' : '尚未就绪';
    return {
      id: language.languageId,
      label: `${settings?.displayName ?? language.languageId} · ${status}`,
      failures,
      waits,
    };
  });
  const waitingLanguages = languageRows.filter((row) => row.waits);
  const checkedLanguages = languageRows.filter((row) => !row.waits);
  const waitingLabels = groups.waiting
    .filter((item) => item.code !== 'LANGUAGE' || waitingLanguages.length === 0)
    .map((item) => waitingCheckLabels[item.code]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onCloseComplete();
      }}
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{isPublic ? '公开设置' : '检查与公开'}</DialogTitle>
          <DialogDescription>
            {isPublic
              ? '题目已公开。取消公开后变回私有，已有提交记录保留。'
              : '公开后学生立即可见。'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-w-0 gap-4">
          {checkPending ? (
            <AsyncState
              variant="loading"
              size="inline"
              title="正在运行公开检查…"
              progressLabel="正在运行公开检查…"
            >
              {null}
            </AsyncState>
          ) : null}
          <PublishCheckGroup
            title="待处理"
            checks={groups.failed}
            draftIssues={draftIssues}
            onResolve={onResolve}
          />
          {waitingLabels.length > 0 || waitingLanguages.length > 0 ? (
            <section
              aria-label="待检查"
              className="bg-surface-subtle rounded-item grid min-w-0 gap-1 px-3 py-2.5"
            >
              <h3 className="text-fg-2 font-heading text-xs">待检查</h3>
              {waitingLanguages.length > 0 ? (
                <ul aria-label="待检查语言" className="text-fg-2 grid gap-1 text-sm">
                  {waitingLanguages.map(({ id, label }) => (
                    <li key={id}>{label}</li>
                  ))}
                </ul>
              ) : null}
              {waitingLabels.length > 0 ? (
                <Text size="sm" tone="muted">
                  {waitingLabels.join('、')}
                </Text>
              ) : null}
              <Text size="xs" tone="meta">
                测试数据就绪后继续检查。
              </Text>
            </section>
          ) : null}
          <PublishCheckGroup
            title="已通过"
            checks={groups.passed}
            draftIssues={draftIssues}
            onResolve={onResolve}
          />
        </div>
        {checkedLanguages.length > 0 ? (
          <ul aria-label="各语言检查" className="grid gap-1">
            {checkedLanguages.map(({ id, label, failures }) => (
              <li key={id} className="text-fg-2 text-xs">
                {failures.length === 0 ? (
                  <span className="block px-2.5 py-1.5">{label}</span>
                ) : (
                  <details>
                    <summary className="hover:bg-surface-hover focus-visible:outline-ring rounded-field min-h-8 cursor-pointer px-2.5 py-2 focus-visible:outline-1">
                      {label}
                    </summary>
                    <ul className="text-fg-meta grid gap-1 px-3 pt-1 pb-2">
                      {failures.map((item) => (
                        <li key={item.code}>{item.message}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {checkError ? (
          <Text className="text-danger" size="sm" role="alert">
            {checkError}
          </Text>
        ) : null}
        {blockedReason ? <BlockedReason>{blockedReason}</BlockedReason> : null}
        {actionError ? (
          <Text className="text-danger" size="sm" role="alert">
            {actionError}
          </Text>
        ) : null}

        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" size="sm" loading={checkFetching} onClick={onRecheck}>
            <RotateCcw aria-hidden="true" />
            重新检查
          </Button>
          {isPublic ? (
            <Button
              variant="secondary"
              loading={acting}
              disabled={blockedReason !== undefined}
              onClick={onUnpublish}
            >
              取消公开
            </Button>
          ) : (
            <Button
              loading={acting}
              disabled={
                blockedReason !== undefined || !!checkError || checkFetching || !check?.ready
              }
              onClick={onPublish}
            >
              公开题目
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmationDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  loading = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  loading?: boolean;
}) {
  const [error, setError] = useState<string>();
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (loading) return;
        onOpenChange(nextOpen);
        if (!nextOpen) setError(undefined);
      }}
    >
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error ? (
          <Text className="text-danger" size="sm" role="alert">
            {error}
          </Text>
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="secondary" disabled={loading} />}>取消</DialogClose>
          <Button
            variant="danger"
            loading={loading}
            onClick={() => {
              void (async () => {
                setError(undefined);
                try {
                  await onConfirm();
                  onOpenChange(false);
                } catch (caught) {
                  setError(apiErrorMessage(caught, '操作失败，请刷新状态后重试。'));
                }
              })();
            }}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
