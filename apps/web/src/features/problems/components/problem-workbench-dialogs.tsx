import {
  Button,
  cn,
  Disclosure,
  Dropdown,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
  Typography,
  typographyVariants,
} from '@heroui/react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Database,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { RequestState } from '@/components/request-state';
import { editorSyntax } from '@/features/languages/language';
import type { AdminProblem, ProblemLanguageLimits, PublishCheckItem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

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
    <p role="status" className="text-muted min-w-0 text-sm">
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
    <TextField
      className="min-w-0"
      fullWidth
      inputMode="decimal"
      value={value}
      isDisabled={disabled}
      onChange={onChange}
    >
      <Label>
        {label} <span className="text-muted">({unit})</span>
      </Label>
      <Input {...(placeholder ? { placeholder } : {})} />
    </TextField>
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
      <Button variant="outline" isPending={loading} onPress={() => void load()}>
        {loading && <Spinner size="sm" color="current" />}
        载入已保存标程
      </Button>
      {error && (
        <span className="text-danger-soft-foreground text-xs" role="alert">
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
    <section aria-label="标定" className="studio-panel grid min-w-0 gap-5 pb-8">
      {onReturnToCheck && !resultMessage && (
        <Button variant="ghost" className="-ml-2 w-fit" onPress={onReturnToCheck}>
          <ArrowLeft aria-hidden="true" />
          返回公开检查
        </Button>
      )}
      {blockedReason ? <BlockedReason>{blockedReason}</BlockedReason> : null}
      {!hasTestData ? (
        <div className="bg-surface flex min-w-0 flex-wrap items-center gap-3 rounded-xl border p-4 sm:p-5">
          <Database aria-hidden className="text-muted size-5" />
          <Typography type="body-sm" weight="medium" className="mr-auto">
            标定需要测试数据
          </Typography>
          <Button variant={showForm ? 'outline' : 'primary'} onPress={onOpenTestData} size="lg">
            去准备测试数据
          </Button>
        </div>
      ) : null}
      {showForm ? (
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-8">
          <section aria-label="标定用正确解法" className="grid min-w-0 gap-3">
            {configuration}
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <h3 className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}>
                标定用正确解法
              </h3>
              <span className="text-muted text-sm">
                {codeMode === 'CORE' ? '函数或类' : '完整程序'} · 仅本次使用
              </span>
              {editable && !running && !referenceSource && answerSource?.trim() && (
                <Button variant="outline" onPress={() => onReferenceSourceChange(answerSource)}>
                  使用生成答案的标程
                </Button>
              )}
              {editable &&
                !running &&
                !referenceSource &&
                planSource?.trim() &&
                planSource !== answerSource && (
                  <Button variant="outline" onPress={() => onReferenceSourceChange(planSource)}>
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
            className="bg-surface text-surface-foreground shadow-surface grid min-w-0 gap-4 rounded-xl p-4 md:p-5"
          >
            <h3 className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}>
              运行限制
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="min-w-0 text-sm">
                {limitsContext.current}
              </p>
              {limitsContext.retry ? (
                <Button type="button" variant="ghost" onPress={limitsContext.retry}>
                  重试读取当前限制
                </Button>
              ) : null}
            </div>
            {!limitsContext.loading ? (
              <Typography type="body-sm" color="muted" className="min-w-0">
                {limitsContext.origin}
              </Typography>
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
              <Typography type="body-sm" color="muted" className="min-w-0">
                {limitsContext.impact}
              </Typography>
            ) : null}
            <div className="grid min-w-0 gap-2 border-t pt-4">
              {resultMessage ? (
                <p
                  role="status"
                  className="bg-success-soft text-success-soft-foreground flex min-w-0 items-start gap-2 rounded-xl px-3 py-2 text-sm"
                >
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {resultMessage}
                </p>
              ) : null}
              {errorMessage ? (
                <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
                  {errorMessage}
                </p>
              ) : null}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {!running && resultMessage && (
                  <Button variant="primary" onPress={onReturnToCheck ?? onReview} size="lg">
                    检查与公开
                  </Button>
                )}
                <Button
                  variant={resultMessage ? 'outline' : 'primary'}
                  isPending={running}
                  isDisabled={
                    blockedReason !== undefined || !canEditLimits || !referenceSource.trim()
                  }
                  onPress={onRun}
                  size="lg"
                >
                  {running && <Spinner size="sm" color="current" />}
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
  basePicker,
}: {
  title: string;
  basePicker?: ReactNode;
  checks: PublishCheckItem[];
  draftIssues: PublishDraftIssues;
  onResolve: ResolvePublishCheck;
}) {
  if (checks.length === 0) return null;

  return (
    <section className="bg-surface text-surface-foreground shadow-surface grid min-w-0 overflow-hidden rounded-xl">
      <h3
        className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base({
          class:
            'bg-surface-secondary text-surface-secondary-foreground border-separator border-b px-4 py-3',
        })}
      >
        {title}
      </h3>
      <ul className="divide-separator grid min-w-0 divide-y px-4">
        {checks.map((item) => {
          const details = detailedPublishActions(item, draftIssues);
          const action =
            item.passed || details.length || (item.code === 'SAMPLES' && draftIssues.hasSamples)
              ? undefined
              : publishCheckActions.get(item.code);
          return (
            <li
              key={item.code}
              tabIndex={-1}
              data-check-origin={item.code}
              className="focus-visible:outline-focus grid min-w-0 scroll-mt-36 rounded-lg py-1.5 focus-visible:outline-2"
            >
              <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 text-sm">
                {item.passed ? (
                  <CheckCircle2
                    className="text-success-soft-foreground size-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle
                    className="text-danger-soft-foreground size-4 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span
                  className={cn(
                    'min-w-0 flex-1',
                    item.passed ? 'text-muted' : 'text-default-foreground',
                  )}
                >
                  <span className="sr-only">{item.passed ? '已通过。' : '未通过。'}</span>
                  {item.message}
                </span>
                {item.code === 'CALIBRATION' && basePicker ? (
                  basePicker
                ) : action ? (
                  <Button
                    className="text-foreground hover:bg-default hover:text-default-foreground"
                    variant="ghost"
                    onPress={() => onResolve(item.code)}
                  >
                    {action}
                    <ChevronRight aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
              {details.length > 0 ? (
                <ul className="flex flex-wrap gap-1 pl-4">
                  {details.map(({ label, target }) => (
                    <li key={target}>
                      <Button
                        className="text-foreground hover:bg-default hover:text-default-foreground"
                        variant="ghost"
                        onPress={() => onResolve(item.code, target)}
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
  onRepairLanguage,
  calibrating,
  languageLimits,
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
  onRepairLanguage: (id: string, action: 'configure' | 'calibrate' | 'base') => void;
  calibrating: boolean;
  languageLimits: ProblemLanguageLimits[] | undefined;
  onResolve: ResolvePublishCheck;
}) {
  // 刷新失败时不能用上一次成功的数据提供修复入口。
  if (checkError) check = undefined;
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
      name: settings?.displayName ?? language.languageId,
      label: `${settings?.displayName ?? language.languageId} · ${status}`,
      failures,
      hasIssue,
      waits,
    };
  });
  // 仅当逐语言限制明确为缺少基础标定，且该语言的其他检查都已通过，才合并处理。
  const missingBase = languageRows.filter(
    (row) =>
      !row.hasIssue &&
      row.failures.length === 1 &&
      row.failures[0]?.code === 'CALIBRATION' &&
      languageLimits?.some(
        (limit) => limit.languageId === row.id && limit.unavailableReason === 'NO_CALIBRATION',
      ),
  );
  const sharedBase =
    groups.failed.some((item) => item.code === 'CALIBRATION') && missingBase.length > 1;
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
  // 只有一种已就绪语言时，摘要已说明结果，保留有差异的逐语言明细。
  const checkedLanguages = languageRows.filter(
    (row) =>
      !(sharedBase && missingBase.includes(row)) &&
      !row.waits &&
      (languageRows.length > 1 || row.failures.length > 0 || !readyNames.length),
  );
  const waitingLabels = groups.waiting
    .filter((item) => item.code !== 'LANGUAGE' || waitingLanguages.length === 0)
    .map((item) => waitingCheckLabels[item.code]);

  return (
    <section
      aria-label={isPublic ? '公开设置' : '检查与公开'}
      className="studio-panel grid min-w-0 items-start gap-5 pb-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8"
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
          basePicker={
            sharedBase && (
              <Dropdown>
                <Button size="sm" variant="secondary" isDisabled={calibrating}>
                  选择基准语言 · {missingBase.length} 门
                </Button>
                <Dropdown.Popover placement="bottom end">
                  <Dropdown.Menu aria-label="选择基准语言">
                    {missingBase.map(({ id, name }) => (
                      <Dropdown.Item
                        key={id}
                        id={id}
                        textValue={name}
                        onAction={() => onRepairLanguage(id, 'base')}
                      >
                        <Label>{name}</Label>
                      </Dropdown.Item>
                    ))}
                  </Dropdown.Menu>
                </Dropdown.Popover>
              </Dropdown>
            )
          }
          draftIssues={draftIssues}
          onResolve={onResolve}
        />
        {waitingLabels.length > 0 || waitingLanguages.length > 0 ? (
          <section
            aria-label="待检查"
            className="text-default-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-dashed px-4 py-3 text-sm"
          >
            <h3
              className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base({
                class: 'inline-flex items-center gap-2',
              })}
            >
              <CircleDashed aria-hidden className="size-4" />
              待检查
            </h3>
            <Typography type="body-sm" className="min-w-0 break-words">
              {[...waitingLanguages.map((language) => language.name), ...waitingLabels].join('、')}
            </Typography>
            <Typography type="body-sm" color="muted" className="sm:ml-auto">
              测试数据就绪后检查
            </Typography>
          </section>
        ) : null}
        <PublishCheckGroup
          title="已通过"
          checks={groups.passed}
          draftIssues={draftIssues}
          onResolve={onResolve}
        />
        {checkError && (
          <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
            {checkError}
          </p>
        )}
      </div>
      <div className="bg-surface text-surface-foreground shadow-surface grid min-w-0 gap-3 rounded-xl p-4 lg:sticky lg:top-32 lg:p-5">
        <h2 className={typographyVariants({ type: 'h6' }).base()}>
          {isPublic ? '公开设置' : '检查与公开'}
        </h2>
        <Typography type="body-sm" color="muted" className="wrap-anywhere">
          {problem.testData?.testcaseCount ?? 0} 组测试数据
          {readyNames.length > 0 && ` · 可作答语言 ${readyNames.join('、')}`}
        </Typography>
        {checkedLanguages.length > 0 ? (
          <ul aria-label="各语言检查" className="grid gap-1">
            {checkedLanguages.map(({ id, name, label, failures, hasIssue }) => (
              <li
                key={id}
                data-check-origin={id}
                tabIndex={-1}
                className="text-default-foreground focus-visible:outline-focus scroll-mt-36 rounded-lg text-sm focus-visible:outline-2"
              >
                {failures.length === 0 ? (
                  <span className="text-success-soft-foreground flex items-center gap-2 px-2.5 py-1.5">
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                    {label}
                  </span>
                ) : (
                  <Disclosure>
                    <Disclosure.Heading level={3}>
                      <Button
                        slot="trigger"
                        variant="ghost"
                        size="sm"
                        fullWidth
                        className="justify-between text-start whitespace-normal"
                      >
                        {label}
                        <Disclosure.Indicator />
                      </Button>
                    </Disclosure.Heading>
                    <Disclosure.Content>
                      <Disclosure.Body className="grid justify-items-start gap-2">
                        <ul className="text-muted grid gap-1 wrap-anywhere">
                          {failures.map((item) => (
                            <li key={item.code}>{item.message}</li>
                          ))}
                        </ul>
                        {hasIssue ||
                        (failures.some((item) => item.code === 'LANGUAGE') &&
                          !failures.some((item) => item.code === 'ONLINE_JUDGE_NODE')) ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => onRepairLanguage(id, 'configure')}
                          >
                            配置 {name}
                          </Button>
                        ) : failures.some((item) => item.code === 'ONLINE_JUDGE_NODE') ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => onResolve('ONLINE_JUDGE_NODE')}
                          >
                            查看 {name} 判题节点
                          </Button>
                        ) : failures.some((item) => item.code === 'CALIBRATION') &&
                          !waitsForTestData ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            isDisabled={calibrating}
                            onPress={() => onRepairLanguage(id, 'calibrate')}
                          >
                            标定 {name}
                          </Button>
                        ) : null}
                      </Disclosure.Body>
                    </Disclosure.Content>
                  </Disclosure>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <Typography type="body-sm" className="text-default-foreground">
          {isPublic
            ? '题目已公开。取消公开后变回私有，已有提交记录保留。'
            : '公开后，任何人都能立即查看题面。'}
        </Typography>
        {blockedReason ? <BlockedReason>{blockedReason}</BlockedReason> : null}
        {actionError ? (
          <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
            {actionError}
          </p>
        ) : null}

        <div className="flex min-w-0 flex-wrap items-center gap-2 border-t pt-4">
          <Button variant="outline" isPending={checkFetching} onPress={onRecheck}>
            {checkFetching && <Spinner size="sm" color="current" />}
            <RotateCcw aria-hidden="true" />
            重新检查
          </Button>
          {isPublic ? (
            <Button
              variant="outline"
              isPending={acting}
              isDisabled={blockedReason !== undefined}
              onPress={onUnpublish}
              size="lg"
            >
              {acting && <Spinner size="sm" color="current" />}
              取消公开
            </Button>
          ) : (
            <Button
              isPending={acting}
              isDisabled={
                blockedReason !== undefined || !!checkError || checkFetching || !check?.ready
              }
              onPress={onPublish}
              size="lg"
            >
              {acting && <Spinner size="sm" color="current" />}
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
    <Modal.Backdrop
      isOpen={open}
      onOpenChange={(nextOpen) => {
        if (loading) return;
        onOpenChange(nextOpen);
        if (!nextOpen) setError(undefined);
      }}
    >
      <Modal.Container size="sm">
        <Modal.Dialog className="gap-4 overflow-y-auto max-sm:p-4">
          <Modal.Header className="pr-7">
            <Modal.Heading>{title}</Modal.Heading>
            <Typography type="body-sm" color="muted">
              {description}
            </Typography>
          </Modal.Header>
          {error ? (
            <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
              {error}
            </p>
          ) : null}
          <Modal.Footer>
            <Button slot="close" variant="outline" isDisabled={loading} size="lg">
              取消
            </Button>
            <Button
              variant="danger"
              isDisabled={confirmDisabled}
              isPending={loading}
              onPress={() => {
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
              {loading && <Spinner size="sm" color="current" />}
              {confirmLabel}
            </Button>
          </Modal.Footer>
          <Modal.CloseTrigger aria-label="关闭" />
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
