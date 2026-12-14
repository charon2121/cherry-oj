import { ArrowLeft, CheckCircle2, ChevronRight, RotateCcw, XCircle } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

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

import { getMaterials } from '../api/problem-package-api';
import type { CalibrationLimits, CalibrationLimitsContext } from '../hooks/use-problem-calibration';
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

// 按需读取并立即提取当前语言的标程。切换题目、语言、输入源码或关闭时取消读取。
function LoadReference({
  problem,
  languageId,
  onLoad,
}: {
  problem: AdminProblem;
  languageId: string;
  onLoad: (source: string) => void;
}) {
  const request = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), []);
  async function load() {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const material = await getMaterials(problem.id, controller.signal);
      if (controller.signal.aborted) return;
      const source = material.references.find(
        (item) => item.languageId === languageId,
      )?.referenceSource;
      if (material.rowVersion !== problem.rowVersion) setError('题目已更新，请刷新后再载入。');
      else if (source?.trim()) onLoad(source);
      else setError('出题材料中没有这门语言的标程，可直接填写。');
    } catch (error) {
      if (!controller.signal.aborted) setError(apiErrorMessage(error, '标程读取失败，请重试。'));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  return (
    <>
      <Button variant="secondary" size="sm" loading={loading} onClick={() => void load()}>
        载入已保存标程
      </Button>
      {error && (
        <span className="text-danger text-xs" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function CalibrationDialog({
  problem,
  open,
  onOpenChange,
  limits,
  limitsContext,
  onLimitsChange,
  codeMode,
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
  onReturnToCheck,
  running,
  resultMessage,
  errorMessage,
  onRun,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  problem: AdminProblem;
  limits: CalibrationLimits;
  limitsContext: CalibrationLimitsContext;
  onLimitsChange: (limits: CalibrationLimits) => void;
  codeMode: AdminProblem['codeMode'];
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
  onReturnToCheck?: (() => void) | undefined;
  running: boolean;
  resultMessage: string | undefined;
  errorMessage: string | undefined;
  onRun: () => void;
}) {
  const showForm = hasTestData || hasReferenceSource || running;
  const canEditLimits = editable && !running && !limitsContext.loading;
  const referenceLabel = codeMode === 'CORE' ? '参考核心代码' : '参考程序';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size={showForm ? 'lg' : 'md'}
        className={cn(
          'flex min-w-0 flex-col gap-0 overflow-hidden p-0 sm:p-0',
          showForm && 'max-w-5xl',
        )}
      >
        <DialogHeader className="border-border-soft shrink-0 border-b px-4 py-3 pr-14 sm:px-6 sm:pr-14">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <DialogTitle>标定</DialogTitle>
            <span className="text-fg-muted min-w-0 truncate text-sm">
              {problem.title} · {languageName}
            </span>
          </div>
          {onReturnToCheck ? (
            <Button variant="ghost" size="sm" className="-ml-2 w-fit" onClick={onReturnToCheck}>
              <ArrowLeft aria-hidden="true" />
              返回公开检查
            </Button>
          ) : null}
        </DialogHeader>
        <div className="grid min-h-0 gap-4 overflow-y-auto px-4 py-4 sm:px-6">
          {hasTestData && blockedReason ? <BlockedReason>{blockedReason}</BlockedReason> : null}
          {!hasTestData ? (
            <div className="grid justify-items-start gap-2">
              <Text size="sm">先准备测试数据。</Text>
              <Button variant={showForm ? 'secondary' : 'primary'} onClick={onOpenTestData}>
                去准备测试数据
              </Button>
            </div>
          ) : null}
          {showForm ? (
            <>
              {configuration}
              <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <section aria-label="标定用正确解法" className="grid min-w-0 gap-2">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <h3 className="text-foreground font-heading text-sm">标定用正确解法</h3>
                    <span className="text-fg-meta text-xs">
                      {codeMode === 'CORE' ? '函数或类' : '完整程序'} · 仅本次使用
                    </span>
                    {open && editable && !running && !referenceSource && (
                      <LoadReference
                        key={languageId + ':' + problem.rowVersion}
                        problem={problem}
                        languageId={languageId}
                        onLoad={onReferenceSourceChange}
                      />
                    )}
                  </div>
                  <CodeBlockEditor
                    key={languageId}
                    mode="code"
                    language={editorSyntax(languageId)}
                    size="compact"
                    value={referenceSource}
                    readOnly={!editable || running}
                    aria-label={`${languageName} ${referenceLabel}编辑器`}
                    onChange={onReferenceSourceChange}
                  />
                </section>
                <section
                  aria-label="运行限制"
                  className="border-border-soft grid min-w-0 gap-2 border-t pt-3"
                >
                  <h3 className="text-foreground font-heading text-sm">运行限制</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <Text size="sm" role="status">
                      {limitsContext.current}
                    </Text>
                    {limitsContext.retry ? (
                      <Button type="button" size="sm" variant="ghost" onClick={limitsContext.retry}>
                        重试读取当前限制
                      </Button>
                    ) : null}
                  </div>
                  {!limitsContext.loading ? (
                    <Text size="sm" tone="meta">
                      {limitsContext.origin}
                    </Text>
                  ) : null}
                  <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
                    <LimitInput
                      label="CPU 时间"
                      unit="秒"
                      value={limits.cpuSeconds}
                      disabled={!canEditLimits}
                      onChange={(cpuSeconds) => onLimitsChange({ ...limits, cpuSeconds })}
                    />
                    <LimitInput
                      label="内存"
                      unit="MiB"
                      value={limits.memoryMib}
                      disabled={!canEditLimits}
                      onChange={(memoryMib) => onLimitsChange({ ...limits, memoryMib })}
                    />
                    <LimitInput
                      label="墙钟时间"
                      unit="秒"
                      placeholder="可选"
                      value={limits.clockSeconds}
                      disabled={!canEditLimits}
                      onChange={(clockSeconds) => onLimitsChange({ ...limits, clockSeconds })}
                    />
                  </div>
                  {hasTestData && editable ? (
                    <Text size="sm" tone="muted">
                      {limitsContext.impact}
                    </Text>
                  ) : null}
                </section>
              </div>
            </>
          ) : null}
        </div>
        <div className="border-border-soft grid max-h-[40dvh] shrink-0 gap-2 overflow-y-auto border-t px-4 py-3 empty:hidden sm:px-6">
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
            <DialogFooter className="items-center justify-between pt-0 sm:justify-between">
              <Text size="xs" tone="meta">
                {languageName} · {problem.testData?.testcaseCount ?? 0} 组测试数据 ·
                标定源码仅供本次运行，不写入出题材料
              </Text>
              <Button
                loading={running}
                disabled={blockedReason !== undefined || !canEditLimits || !referenceSource.trim()}
                onClick={onRun}
              >
                运行{referenceLabel}标定
              </Button>
            </DialogFooter>
          ) : null}
        </div>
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
    <section className="border-border-soft rounded-item grid min-w-0 overflow-hidden border">
      <h3 className="bg-surface-subtle text-fg-2 font-heading px-3 py-2 text-sm">{title}</h3>
      <ul className="divide-border-soft grid min-w-0 divide-y px-3">
        {checks.map((item) => {
          const details = detailedPublishActions(item, draftIssues);
          const action =
            item.passed || details.length || (item.code === 'SAMPLES' && draftIssues.hasSamples)
              ? undefined
              : publishCheckActions.get(item.code);
          return (
            <li key={item.code} className="grid min-w-0 py-1.5">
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
    </section>
  );
}

export function PublishDialog({
  problem,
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
  previewAction,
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
  problem: AdminProblem;
  onCloseComplete: () => void;
  check: WorkbenchPublishCheck | undefined;
  draftIssues: PublishDraftIssues;
  codeMode: AdminProblem['codeMode'];
  languages: AdminProblem['allowedLanguages'];
  checkPending: boolean;
  checkFetching: boolean;
  checkError: string | undefined;
  onRecheck: () => void;
  previewAction: ReactNode;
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
  const readyNames =
    checkError || checkPending
      ? []
      : (check?.languages ?? [])
          .filter((item) => item.ready)
          .map(
            (item) =>
              languages.find((lang) => lang.id === item.languageId)?.displayName ?? item.languageId,
          );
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
      <DialogContent size="md" className="flex flex-col gap-0 overflow-hidden p-0 sm:p-0">
        <DialogHeader className="border-border-soft shrink-0 border-b px-4 py-4 pr-14 sm:px-6 sm:pr-14">
          <DialogTitle>{isPublic ? '公开设置' : '检查与公开'}</DialogTitle>
          <div className="text-fg-2 min-w-0 text-sm">
            <p className="line-clamp-2 wrap-anywhere" title={problem.title}>
              {problem.title}
            </p>
            <p className="text-fg-meta font-mono text-xs wrap-anywhere">{problem.slug}</p>
            <p className="text-fg-muted mt-1 text-xs wrap-anywhere">
              {problem.testData?.testcaseCount ?? 0} 组测试数据
              {readyNames.length > 0 && ` · 可作答语言 ${readyNames.join('、')}`}
            </p>
          </div>
          <DialogDescription>
            {isPublic
              ? '题目已公开。取消公开后变回私有，已有提交记录保留。'
              : '公开后学生立即可见。'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 min-w-0 gap-4 overflow-y-auto px-4 py-4 sm:px-6">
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
        </div>

        <DialogFooter className="border-border-soft shrink-0 border-t px-4 py-3 sm:justify-between sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" loading={checkFetching} onClick={onRecheck}>
              <RotateCcw aria-hidden="true" />
              重新检查
            </Button>
            {previewAction}
          </div>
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
  confirmDisabled = false,
  onConfirm,
  loading = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  confirmDisabled?: boolean;
  onConfirm: () => void | Promise<void>;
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
            disabled={confirmDisabled}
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
