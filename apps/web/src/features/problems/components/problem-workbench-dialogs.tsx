import {
  Button,
  cn,
  Disclosure,
  Dropdown,
  Input,
  Label,
  Modal,
  SearchField,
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
  Play,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { OptionFilter } from '@/components/option-filter';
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
      <Button variant="outline" size="sm" isPending={loading} onPress={() => void load()}>
        {loading && <Spinner size="sm" color="current" />}
        载入已保存标程
      </Button>
      {error && (
        <span className="text-danger-soft-foreground text-sm" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function CalibrationPanel({
  problem,
  dataNotice,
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
  dataNotice: ReactNode;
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
  const actions = useRef<HTMLDivElement>(null);
  const submittedHere = useRef(false);

  // 结果会改变操作区高度。只在本次运行结束且仍停留在操作区时，补齐被挤出视口的部分。
  useEffect(() => {
    if (!submittedHere.current || running || !(resultMessage || errorMessage)) return;
    submittedHere.current = false;
    const area = actions.current;
    if (
      !area ||
      (document.activeElement !== document.body && !area.contains(document.activeElement))
    )
      return;
    const bounds = area.getBoundingClientRect();
    if (bounds.top < window.innerHeight && bounds.bottom > 0)
      area.scrollIntoView({ block: 'nearest' });
  }, [running, resultMessage, errorMessage]);
  return (
    <section aria-label="标定" className="studio-panel grid min-w-0 gap-4 pb-8">
      {dataNotice}
      {onReturnToCheck && !resultMessage && (
        <Button variant="ghost" className="-ml-2 w-fit" onPress={onReturnToCheck}>
          <ArrowLeft aria-hidden="true" />
          {problem.visibility === 'PUBLIC' ? '返回公开设置' : '返回公开检查'}
        </Button>
      )}
      {!showForm && blockedReason && !dataNotice ? (
        <BlockedReason>{blockedReason}</BlockedReason>
      ) : null}
      {!hasTestData && !dataNotice ? (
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
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(19rem,2fr)] lg:gap-6">
          <section aria-label="标定用正确解法" className="grid min-w-0 gap-3">
            {configuration}
            <div className="flex min-h-9 flex-wrap items-center gap-2">
              <h3
                className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base({
                  class: 'mr-auto',
                })}
              >
                标定用正确解法
              </h3>
              {editable && !running && !referenceSource && answerSource?.trim() && (
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() => onReferenceSourceChange(answerSource)}
                >
                  使用生成答案的标程
                </Button>
              )}
              {editable &&
                !running &&
                !referenceSource &&
                planSource?.trim() &&
                planSource !== answerSource && (
                  <Button
                    variant="outline"
                    size="sm"
                    onPress={() => onReferenceSourceChange(planSource)}
                  >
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
              caption={codeMode === 'CORE' ? '函数或类 · 仅本次使用' : '完整程序 · 仅本次使用'}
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
            className="bg-surface text-surface-foreground shadow-surface @container/limits grid min-w-0 gap-3 rounded-xl p-4 md:p-5"
          >
            <h3 className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}>
              运行限制
            </h3>
            <div className="grid min-w-0 justify-items-start gap-1">
              <p role="status" className="min-w-0 text-sm wrap-anywhere">
                {limitsContext.current}
              </p>
              {limitsContext.retry ? (
                <Button type="button" variant="ghost" onPress={limitsContext.retry}>
                  重试读取当前限制
                </Button>
              ) : null}
              {!limitsContext.loading && !resultMessage ? (
                <Typography type="body-sm" color="muted" className="min-w-0">
                  {limitsContext.origin}
                </Typography>
              ) : null}
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-2 @min-[21rem]/limits:grid-cols-3 [&>:last-child]:col-span-full @min-[21rem]/limits:[&>:last-child]:col-span-1">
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
            {hasTestData && editable && !resultMessage ? (
              <Typography type="body-sm" color="muted" className="min-w-0">
                {limitsContext.impact}
              </Typography>
            ) : null}
            <div
              ref={actions}
              className="border-separator grid min-w-0 scroll-mt-[var(--studio-top,8rem)] scroll-mb-4 gap-3 border-t pt-3"
            >
              {blockedReason && !dataNotice ? <BlockedReason>{blockedReason}</BlockedReason> : null}
              {resultMessage && !dataNotice ? (
                <p
                  role="status"
                  className="bg-success-soft text-success-soft-foreground flex min-w-0 items-start gap-2 rounded-xl px-3 py-2 text-sm"
                >
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {resultMessage}
                </p>
              ) : null}
              {errorMessage ? (
                <p
                  role="alert"
                  className="bg-danger-soft text-danger-soft-foreground flex min-w-0 items-start gap-2 rounded-xl px-3 py-2 text-sm wrap-anywhere"
                >
                  <XCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {errorMessage}
                </p>
              ) : null}
              {!running && resultMessage && !dataNotice ? (
                <Button fullWidth onPress={onReview} size="lg">
                  {problem.visibility === 'PUBLIC' ? '公开设置' : '检查与公开'}
                  <ChevronRight aria-hidden />
                </Button>
              ) : (
                <Button
                  fullWidth
                  variant={blockedReason ? 'outline' : 'primary'}
                  isPending={running}
                  isDisabled={
                    blockedReason !== undefined ||
                    !hasTestData ||
                    !canEditLimits ||
                    !referenceSource.trim()
                  }
                  onPress={() => {
                    submittedHere.current = true;
                    onRun();
                  }}
                  size="lg"
                >
                  {running ? <Spinner size="sm" color="current" /> : <Play aria-hidden />}
                  {running ? '正在标定…' : `运行${referenceLabel}标定`}
                </Button>
              )}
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
  languageName,
  dataPending,
}: {
  title: string;
  languageName: string | undefined;
  dataPending: boolean;
  basePicker?: ReactNode;
  checks: PublishCheckItem[];
  draftIssues: PublishDraftIssues;
  onResolve: ResolvePublishCheck;
}) {
  if (checks.length === 0) return null;
  const passed = checks.every((item) => item.passed);

  return (
    <section
      className={cn(
        '@container grid min-w-0 gap-2 rounded-xl py-4',
        !passed && 'bg-surface text-surface-foreground shadow-surface px-4',
      )}
    >
      <div className={cn('flex items-center gap-2', passed && 'text-muted')}>
        <h3 className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}>
          {title}
        </h3>
        <span className={cn('text-sm tabular-nums', !passed && 'text-danger-soft-foreground')}>
          {checks.length}
        </span>
      </div>
      <ul
        className={cn(
          'grid min-w-0',
          passed ? 'gap-x-4 gap-y-2 @lg:grid-cols-2' : 'divide-separator divide-y',
        )}
      >
        {checks.map((item) => {
          const languageCheck =
            item.code === 'CALIBRATION' ||
            item.code === 'ONLINE_JUDGE_NODE' ||
            item.code === 'LANGUAGE';
          const needsSavedData = item.code === 'TEST_DATA' || item.code === 'CALIBRATION';
          const details = detailedPublishActions(item, draftIssues);
          const action =
            item.passed ||
            (needsSavedData && dataPending) ||
            details.length ||
            (item.code === 'SAMPLES' && draftIssues.hasSamples)
              ? undefined
              : publishCheckActions.get(item.code);
          return (
            <li
              key={item.code}
              tabIndex={-1}
              data-check-origin={item.code}
              className={cn(
                'focus-visible:outline-focus grid min-w-0 scroll-mt-[var(--studio-top,8rem)] focus-visible:outline-2',
                !item.passed && 'py-1.5',
              )}
            >
              <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-2 text-sm @sm:grid-cols-[auto_minmax(0,1fr)_auto]">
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
                    'min-w-0 wrap-anywhere',
                    item.passed ? 'text-muted' : 'text-default-foreground',
                  )}
                >
                  <span className="sr-only">{item.passed ? '已通过。' : '未通过。'}</span>
                  {languageCheck &&
                    languageName &&
                    !(item.code === 'CALIBRATION' && basePicker) && (
                      <span className="font-medium">{languageName} · </span>
                    )}
                  {item.message}
                </span>
                {item.code === 'CALIBRATION' && basePicker && !dataPending ? (
                  <div className="col-start-2 justify-self-start @sm:col-start-3">{basePicker}</div>
                ) : action ? (
                  <Button
                    className="col-start-2 justify-self-start @sm:col-start-3"
                    size="sm"
                    variant="secondary"
                    onPress={() => onResolve(item.code)}
                  >
                    {action}
                    <ChevronRight aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
              {details.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-2 pl-6">
                  {details.map(({ label, target }) => (
                    <li key={target}>
                      <Button
                        size="sm"
                        variant="secondary"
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

function BaseLanguagePicker({
  languages,
  disabled,
  onChoose,
}: {
  languages: readonly { id: string; name: string }[];
  disabled: boolean;
  onChoose: (id: string) => void;
}) {
  const searchable = languages.length > 7;
  const menu = (
    <Dropdown.Menu
      aria-label="选择基准语言"
      className="max-h-72"
      renderEmptyState={() => (
        <Typography type="body-sm" color="muted" role="status" className="px-3 py-2">
          没有匹配的语言
        </Typography>
      )}
    >
      {languages.map(({ id, name }) => (
        <Dropdown.Item key={id} id={id} textValue={name} onAction={() => onChoose(id)}>
          <Label className="wrap-anywhere">{name}</Label>
        </Dropdown.Item>
      ))}
    </Dropdown.Menu>
  );
  return (
    <Dropdown>
      <Button size="sm" variant="secondary" isDisabled={disabled}>
        选择基准语言 · {languages.length} 门
      </Button>
      <Dropdown.Popover
        placement="bottom end"
        className={cn('max-w-[calc(100vw-1.5rem)]', searchable && 'w-64')}
      >
        {searchable ? <OptionFilter label="搜索基准语言">{menu}</OptionFilter> : menu}
      </Dropdown.Popover>
    </Dropdown>
  );
}

export function PublishPanel({
  problem,
  dataNotice,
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
  onInspectNodes,
  onRepairLanguage,
  calibrating,
  languageLimits,
}: {
  problem: AdminProblem;
  dataNotice: ReactNode;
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
  onInspectNodes: (id: string) => void;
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
  const checkedLanguageName =
    languages.length > 1 && check?.languages?.length ? candidate?.displayName : undefined;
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
    // 长列表直接显示唯一的阻塞原因，避免逐行展开才能找到同类问题。
    const failure = failures.length === 1 ? failures[0]?.code : undefined;
    const reason =
      failure === 'ONLINE_JUDGE_NODE'
        ? '无在线节点'
        : failure === 'CALIBRATION'
          ? '待标定'
          : failure === 'LANGUAGE'
            ? '待配置'
            : status;
    return {
      id: language.languageId,
      name: settings?.displayName ?? language.languageId,
      label: `${settings?.displayName ?? language.languageId} · ${status}`,
      reason,
      ready: language.ready,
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
      : languageRows.filter((row) => row.ready).map((row) => row.name);
  const waitingLanguages = languageRows.filter((row) => row.waits);
  // 只有一种已就绪语言时，摘要已说明结果，保留有差异的逐语言明细。
  const checkedLanguages = languageRows
    .filter(
      (row) =>
        !(sharedBase && missingBase.includes(row)) &&
        !row.waits &&
        (languageRows.length > 1 || row.failures.length > 0 || !readyNames.length),
    )
    .sort((a, b) => Number(b.failures.length > 0) - Number(a.failures.length > 0));
  const allReady = checkedLanguages.every((row) => row.ready);
  const [languageQuery, setLanguageQuery] = useState('');
  const searchLanguages = checkedLanguages.length > 7;
  const query = languageQuery.trim().toLowerCase();
  const matches =
    !searchLanguages || !query
      ? checkedLanguages
      : checkedLanguages.filter(
          (row) =>
            row.id.includes(query) ||
            row.label.toLowerCase().includes(query) ||
            row.reason.includes(query),
        );
  const waitingLabels = groups.waiting
    .filter((item) => item.code !== 'LANGUAGE' || waitingLanguages.length === 0)
    .map((item) => waitingCheckLabels[item.code]);

  return (
    <section
      aria-label={isPublic ? '公开设置' : '检查与公开'}
      className="studio-panel grid min-w-0 gap-4 pb-8"
    >
      {dataNotice}
      {dataNotice && (
        <h2 className={typographyVariants({ type: 'h6' }).base()}>按已保存的测试数据检查</h2>
      )}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-x-6">
        <div className="grid min-w-0 gap-4 empty:hidden">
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
            languageName={checkedLanguageName}
            dataPending={!!dataNotice}
            basePicker={
              sharedBase && (
                <BaseLanguagePicker
                  languages={missingBase}
                  disabled={calibrating}
                  onChoose={(id) => onRepairLanguage(id, 'base')}
                />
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
              <Typography type="body-sm" className="min-w-0 wrap-anywhere">
                {[
                  ...(waitingLanguages.length > 4
                    ? [waitingLanguages.length + ' 门语言']
                    : waitingLanguages.map((language) => language.name)),
                  ...waitingLabels,
                ].join('、')}
              </Typography>
              <Typography type="body-sm" color="muted" className="sm:ml-auto">
                测试数据就绪后检查
              </Typography>
            </section>
          ) : null}
          {checkError && (
            <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
              {checkError}
            </p>
          )}
        </div>
        <div
          data-publication-summary
          tabIndex={-1}
          className="bg-surface text-surface-foreground shadow-surface focus-visible:outline-focus grid min-w-0 scroll-mt-[var(--studio-top,8rem)] gap-3 rounded-xl p-4 focus-visible:outline-2 lg:sticky lg:top-[var(--studio-top,8rem)] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:p-5"
        >
          <h2 className={typographyVariants({ type: 'h6' }).base()}>
            {isPublic ? '公开设置' : '检查与公开'}
          </h2>
          <Typography type="body-sm" color="muted" className="wrap-anywhere">
            {dataNotice && '已保存 '}
            {problem.testData?.testcaseCount ?? 0} 组测试数据
            {readyNames.length === 1 && ` · 可作答语言 ${readyNames[0]}`}
            {readyNames.length > 1 && ` · ${readyNames.length} 门语言可作答`}
          </Typography>
          {!isPublic && <Typography type="body-sm">公开后，任何人都能立即查看题面。</Typography>}
          {blockedReason && !dataNotice ? <BlockedReason>{blockedReason}</BlockedReason> : null}
          {actionError ? (
            <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
              {actionError}
            </p>
          ) : null}

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button
              variant="outline"
              className="grow"
              isPending={checkFetching}
              onPress={onRecheck}
            >
              {checkFetching && <Spinner size="sm" color="current" />}
              <RotateCcw aria-hidden="true" />
              重新检查
            </Button>
            {!isPublic && (
              <Button
                variant={blockedReason || checkError || !check?.ready ? 'outline' : 'primary'}
                isPending={acting}
                isDisabled={
                  blockedReason !== undefined || !!checkError || checkFetching || !check?.ready
                }
                onPress={onPublish}
                className="grow"
              >
                {acting && <Spinner size="sm" color="current" />}
                公开题目
              </Button>
            )}
          </div>
          {isPublic && (
            <div className="border-separator grid gap-3 border-t pt-3">
              <Typography type="body-sm" color="muted">
                转为私有后保留已有提交记录。
              </Typography>
              <Button
                variant="danger-soft"
                isDisabled={acting || blockedReason !== undefined}
                onPress={onUnpublish}
                fullWidth
              >
                取消公开
              </Button>
            </div>
          )}
        </div>
        <div className="grid min-w-0 gap-4 empty:hidden">
          {checkedLanguages.length > 0 ? (
            <section
              className={cn(
                'bg-surface text-surface-foreground shadow-surface @container grid min-w-0 gap-2 rounded-xl p-4',
                allReady && 'order-last',
              )}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}>
                  各语言检查
                </h3>
                {searchLanguages && (
                  <>
                    <span role="status" className="text-muted text-sm tabular-nums">
                      {query
                        ? `${matches.length} / ${checkedLanguages.length}`
                        : `${checkedLanguages.filter((row) => !row.ready).length} 门未就绪`}
                    </span>
                    <SearchField
                      aria-label="筛选检查语言"
                      variant="secondary"
                      className="ml-auto w-full min-w-0 @md:w-52"
                      value={languageQuery}
                      onChange={setLanguageQuery}
                    >
                      <SearchField.Group>
                        <SearchField.SearchIcon />
                        <SearchField.Input className="min-w-0" placeholder="语言名称、ID 或状态" />
                        <SearchField.ClearButton aria-label="清除语言筛选" />
                      </SearchField.Group>
                    </SearchField>
                  </>
                )}
              </div>
              {!matches.length && (
                <Typography type="body-sm" color="muted">
                  没有匹配的检查项
                </Typography>
              )}
              <ul
                aria-label="各语言检查"
                className="grid min-w-0 items-start gap-1 @lg:grid-cols-2"
              >
                {matches.map(({ id, name, label, reason, failures, hasIssue, ready }) => (
                  <li
                    key={id}
                    data-check-origin={id}
                    tabIndex={-1}
                    className="text-default-foreground focus-visible:outline-focus min-w-0 scroll-mt-[var(--studio-top,8rem)] rounded-lg text-sm wrap-anywhere focus-visible:outline-2"
                  >
                    {failures.length === 0 ? (
                      <span className="flex min-w-0 items-center gap-2 px-2.5 py-1.5">
                        {ready ? (
                          <CheckCircle2
                            className="text-success-soft-foreground size-4 shrink-0"
                            aria-hidden
                          />
                        ) : (
                          <CircleDashed className="text-muted size-4 shrink-0" aria-hidden />
                        )}
                        <span className="min-w-0">
                          {ready && searchLanguages ? (
                            <>
                              {name}
                              <span className="sr-only"> · 可作答</span>
                            </>
                          ) : (
                            label
                          )}
                        </span>
                        {searchLanguages && (
                          <code
                            className="text-muted ml-auto max-w-1/3 truncate text-xs"
                            title={id}
                          >
                            {id}
                          </code>
                        )}
                      </span>
                    ) : (
                      <Disclosure>
                        <Disclosure.Heading level={4}>
                          <Button
                            slot="trigger"
                            variant="ghost"
                            size="sm"
                            fullWidth
                            className="h-auto min-h-8 justify-start py-1.5 text-start wrap-anywhere whitespace-normal"
                          >
                            <XCircle
                              aria-hidden
                              className="text-danger-soft-foreground size-4 shrink-0"
                            />
                            <span className="min-w-0">
                              {searchLanguages ? (
                                <>
                                  {name} <span className="inline-block">· {reason}</span>
                                </>
                              ) : (
                                label
                              )}
                            </span>
                            {searchLanguages && (
                              <code
                                className="text-muted min-w-0 flex-1 truncate text-right text-xs"
                                title={id}
                              >
                                {id}
                              </code>
                            )}
                            <Disclosure.Indicator className="ml-auto shrink-0" />
                          </Button>
                        </Disclosure.Heading>
                        <Disclosure.Content>
                          <Disclosure.Body className="grid min-w-0 justify-items-start gap-2">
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
                                className="h-auto min-h-8 max-w-full py-1.5 wrap-anywhere whitespace-normal"
                                onPress={() => onRepairLanguage(id, 'configure')}
                              >
                                配置 {name}
                              </Button>
                            ) : failures.some((item) => item.code === 'ONLINE_JUDGE_NODE') ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-auto min-h-8 max-w-full py-1.5 wrap-anywhere whitespace-normal"
                                onPress={() => onInspectNodes(id)}
                              >
                                查看 {name} 判题节点
                              </Button>
                            ) : failures.some((item) => item.code === 'CALIBRATION') &&
                              !waitsForTestData &&
                              !dataNotice ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-auto min-h-8 max-w-full py-1.5 wrap-anywhere whitespace-normal"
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
            </section>
          ) : null}

          <PublishCheckGroup
            title="已通过"
            checks={groups.passed}
            languageName={checkedLanguageName}
            dataPending={!!dataNotice}
            draftIssues={draftIssues}
            onResolve={onResolve}
          />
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
