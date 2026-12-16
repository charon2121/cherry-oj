import { ArrowLeft, CheckCircle2, ChevronRight, RotateCcw, XCircle } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { RequestState } from '@/components/request-state';
import { Button } from '@/components/ui/button';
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

export function formatBytes(value: number | null): string {
  if (value === null) return '大小未知';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / 1024 / 1024).toFixed(1)} MiB`;
}

function BlockedReason({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-muted-foreground min-w-0 text-sm">
      {children}
    </p>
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
      <span className="text-secondary-foreground text-sm">
        {label} <span className="text-muted-foreground">({unit})</span>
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
export function LoadReference({
  problem,
  languageId,
  onLoad,
}: {
  problem: AdminProblem;
  languageId: string;
  onLoad: (source: string) => void;
}) {
  const request = useRef<AbortController | null>(null);
  const handleSource = useRef(onLoad);
  useEffect(() => {
    handleSource.current = onLoad;
  }, [onLoad]);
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
      else if (source?.trim()) handleSource.current(source);
      else setError('出题材料中没有这门语言的标程，可直接填写。');
    } catch (error) {
      if (!controller.signal.aborted) setError(apiErrorMessage(error, '标程读取失败，请重试。'));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  return (
    <>
      <Button variant="outline" loading={loading} onClick={() => void load()}>
        载入已保存标程
      </Button>
      {error && (
        <span className="text-destructive text-xs" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function CalibrationPanel({
  problem,
  answerSource,
  planSource,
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
  onReview,
  running,
  resultMessage,
  errorMessage,
  onRun,
}: {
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
  answerSource: string | undefined;
  planSource: string | undefined;
  hasReferenceSource: boolean;
  onReferenceSourceChange: (value: string) => void;
  editable: boolean;
  blockedReason: string | undefined;
  hasTestData: boolean;
  onOpenTestData: () => void;
  onReturnToCheck?: (() => void) | undefined;
  onReview: () => void;
  running: boolean;
  resultMessage: string | undefined;
  errorMessage: string | undefined;
  onRun: () => void;
}) {
  const showForm = hasTestData || hasReferenceSource || running;
  const canEditLimits = editable && !running && !limitsContext.loading;
  const referenceLabel = codeMode === 'CORE' ? '参考核心代码' : '参考程序';
  return (
    <section aria-label="标定" className="grid min-w-0 gap-5 pb-8">
      {onReturnToCheck && !resultMessage && (
        <Button variant="ghost" className="-ml-2 w-fit" onClick={onReturnToCheck}>
          <ArrowLeft aria-hidden="true" />
          返回公开检查
        </Button>
      )}
      {blockedReason ? <BlockedReason>{blockedReason}</BlockedReason> : null}
      {!hasTestData ? (
        <div className="grid justify-items-start gap-2">
          {!blockedReason && <p className="min-w-0 text-sm">先准备测试数据。</p>}
          <Button variant={showForm ? 'outline' : 'default'} onClick={onOpenTestData} size="lg">
            去准备测试数据
          </Button>
        </div>
      ) : null}
      {showForm ? (
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-8">
          <section aria-label="标定用正确解法" className="grid min-w-0 gap-3">
            {configuration}
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <h3 className="text-foreground text-sm font-semibold">标定用正确解法</h3>
              <span className="text-muted-foreground text-xs">
                {codeMode === 'CORE' ? '函数或类' : '完整程序'} · 仅本次使用
              </span>
              {editable && !running && !referenceSource && answerSource?.trim() && (
                <Button variant="outline" onClick={() => onReferenceSourceChange(answerSource)}>
                  使用生成答案的标程
                </Button>
              )}
              {editable &&
                !running &&
                !referenceSource &&
                planSource?.trim() &&
                planSource !== answerSource && (
                  <Button variant="outline" onClick={() => onReferenceSourceChange(planSource)}>
                    使用本次计划标程
                  </Button>
                )}
              {editable && !running && !referenceSource && (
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
              caption={languageName}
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
            className="grid min-w-0 gap-3 border-t pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8"
          >
            <h3 className="text-foreground text-sm font-semibold">运行限制</h3>
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="min-w-0 text-sm">
                {limitsContext.current}
              </p>
              {limitsContext.retry ? (
                <Button type="button" variant="ghost" onClick={limitsContext.retry}>
                  重试读取当前限制
                </Button>
              ) : null}
            </div>
            {!limitsContext.loading ? (
              <p className="text-muted-foreground min-w-0 text-sm">{limitsContext.origin}</p>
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
              <p className="text-muted-foreground min-w-0 text-sm">{limitsContext.impact}</p>
            ) : null}
            <div className="grid min-w-0 gap-2 border-t pt-4">
              {resultMessage ? (
                <p role="status" className="min-w-0 text-sm">
                  {resultMessage}
                </p>
              ) : null}
              {errorMessage ? (
                <p role="alert" className="text-destructive min-w-0 text-sm">
                  {errorMessage}
                </p>
              ) : null}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {!running && resultMessage && (
                  <Button variant="default" onClick={onReturnToCheck ?? onReview} size="lg">
                    检查与公开
                  </Button>
                )}
                <Button
                  variant={resultMessage ? 'outline' : 'default'}
                  loading={running}
                  disabled={
                    blockedReason !== undefined || !canEditLimits || !referenceSource.trim()
                  }
                  onClick={onRun}
                  size="lg"
                >
                  运行{referenceLabel}标定
                </Button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </section>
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
    <section className="border-border grid min-w-0 overflow-hidden rounded-md border">
      <h3 className="bg-muted text-secondary-foreground px-3 py-2 text-sm font-semibold">
        {title}
      </h3>
      <ul className="divide-border grid min-w-0 divide-y px-3">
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
                  <CheckCircle2
                    className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle className="text-destructive size-4 shrink-0" aria-hidden="true" />
                )}
                <span
                  className={cn(
                    'min-w-0 flex-1',
                    item.passed ? 'text-muted-foreground' : 'text-secondary-foreground',
                  )}
                >
                  <span className="sr-only">{item.passed ? '已通过。' : '未通过。'}</span>
                  {item.message}
                </span>
                {action ? (
                  <Button variant="ghost" onClick={() => onResolve(item.code)}>
                    {action}
                    <ChevronRight aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
              {details.length > 0 ? (
                <ul className="grid justify-items-start gap-0.5 pl-4">
                  {details.map(({ label, target }) => (
                    <li key={target}>
                      <Button variant="ghost" onClick={() => onResolve(item.code, target)}>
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

export function PublishPanel({
  problem,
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
  problem: AdminProblem;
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
    <section
      aria-label={isPublic ? '公开设置' : '检查与公开'}
      className="grid min-w-0 items-start gap-5 pb-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8"
    >
      <div className="grid min-w-0 gap-4">
        {checkPending ? (
          <RequestState
            variant="loading"
            size="inline"
            title="正在运行公开检查…"
            progressLabel="正在运行公开检查…"
          >
            {null}
          </RequestState>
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
            className="bg-muted grid min-w-0 gap-1 rounded-md px-3 py-2.5"
          >
            <h3 className="text-secondary-foreground text-xs font-semibold">待检查</h3>
            {waitingLanguages.length > 0 ? (
              <ul aria-label="待检查语言" className="text-secondary-foreground grid gap-1 text-sm">
                {waitingLanguages.map(({ id, label }) => (
                  <li key={id}>{label}</li>
                ))}
              </ul>
            ) : null}
            {waitingLabels.length > 0 ? (
              <p className="text-muted-foreground min-w-0 text-sm">{waitingLabels.join('、')}</p>
            ) : null}
            <p className="text-muted-foreground min-w-0 text-xs">测试数据就绪后继续检查。</p>
          </section>
        ) : null}
        <PublishCheckGroup
          title="已通过"
          checks={groups.passed}
          draftIssues={draftIssues}
          onResolve={onResolve}
        />
        {checkError && (
          <p role="alert" className="text-destructive min-w-0 text-sm">
            {checkError}
          </p>
        )}
      </div>
      <div className="grid min-w-0 gap-3 border-t pt-4 lg:sticky lg:top-32 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
        <h2 className="text-base font-semibold">{isPublic ? '公开设置' : '检查与公开'}</h2>
        <p className="text-muted-foreground text-sm wrap-anywhere">
          {problem.testData?.testcaseCount ?? 0} 组测试数据
          {readyNames.length > 0 && ` · 可作答语言 ${readyNames.join('、')}`}
        </p>
        {checkedLanguages.length > 0 ? (
          <ul aria-label="各语言检查" className="grid gap-1">
            {checkedLanguages.map(({ id, label, failures }) => (
              <li key={id} className="text-secondary-foreground text-xs">
                {failures.length === 0 ? (
                  <span className="block px-2.5 py-1.5">{label}</span>
                ) : (
                  <details>
                    <summary className="hover:bg-accent focus-visible:outline-ring min-h-8 cursor-pointer rounded-lg px-2.5 py-2 focus-visible:outline-2">
                      {label}
                    </summary>
                    <ul className="text-muted-foreground grid gap-1 px-3 pt-1 pb-2">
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
        <p className="text-secondary-foreground text-sm">
          {isPublic ? '题目已公开。取消公开后变回私有，已有提交记录保留。' : '公开后学生立即可见。'}
        </p>
        {blockedReason ? <BlockedReason>{blockedReason}</BlockedReason> : null}
        {actionError ? (
          <p role="alert" className="text-destructive min-w-0 text-sm">
            {actionError}
          </p>
        ) : null}

        <div className="flex min-w-0 flex-wrap items-center gap-2 border-t pt-4">
          <Button variant="outline" loading={checkFetching} onClick={onRecheck}>
            <RotateCcw aria-hidden="true" />
            重新检查
          </Button>
          {isPublic ? (
            <Button
              variant="outline"
              loading={acting}
              disabled={blockedReason !== undefined}
              onClick={onUnpublish}
              size="lg"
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
              size="lg"
            >
              公开题目
            </Button>
          )}
        </div>
      </div>
    </section>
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
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-destructive min-w-0 text-sm">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={loading} size="lg" />}>
            取消
          </DialogClose>
          <Button
            variant="destructive"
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
            size="lg"
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
