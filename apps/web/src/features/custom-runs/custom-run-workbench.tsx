import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleDot,
  Clock3,
  LoaderCircle,
  Minus,
  Play,
  X,
} from 'lucide-react';
import {
  type ComponentRef,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';

import { CopyButton } from '@/components/copy-button';
import { TextEditor } from '@/components/editors/text-editor';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { authKeys } from '@/features/auth/api/session-query';
import { problemLanguage } from '@/features/languages/language';
import type { AuthSessionData, CustomRunData, ProblemDetail } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { modKey, useModEnter } from '@/lib/use-mod-enter';
import { cn } from '@/lib/utils';
import { verdictLabels } from '@/lib/verdict-labels';

import { createCustomRun } from './custom-run-api';
import { type CaseVerdict, caseVerdict } from './sample-check';

// 判定名称与正式提交同一套；只有自测才有的两种结论另起名字。
const caseLabels: Record<CaseVerdict, string> = {
  ...verdictLabels,
  RAN: '运行完成',
  UNCHECKED: '运行完成（输出过长，未比对）',
};
type RunCase = { key: string; name: string; input: string; expected?: string };
type Outcome = { value: CustomRunData; verdict: CaseVerdict };
type Attempt = {
  source: string;
  custom: string;
  cases: RunCase[];
  started: string;
  /** 运行时用的语言显示名，结果头部照它标出。 */
  languageName: string;
};
const CUSTOM = 'custom';
const consoleTabClass =
  'min-h-8 shrink-0 px-1 text-xs @md/console:px-3 @md/console:text-sm data-active:font-semibold focus-visible:outline-offset-[-2px]';
const casePillClass =
  'min-h-7 border-transparent bg-transparent px-2 shadow-none aria-pressed:border-border aria-pressed:bg-accent';
const comparisonClass =
  'border-border divide-border bg-muted rounded-md grid min-w-0 grid-cols-2 divide-x overflow-hidden border [&>section]:rounded-none';

function failed(verdict: CaseVerdict) {
  return verdict !== 'AC' && verdict !== 'RAN' && verdict !== 'UNCHECKED';
}

type SubmissionControls = {
  onSubmissionStart: () => void;
  runControl: ReactNode;
  className: string | undefined;
  renderResults: (submission: ReactNode, actions: ReactNode) => ReactNode;
};

export type RunWorkbenchHandle = { selectSample: (ordinal: number) => void };

export function CustomRunWorkbench({
  ref,
  userId,
  problem,
  source,
  disabled,
  showSubmissionFirst,
  renderSubmission,
  wide = false,
  dock,
}: {
  ref?: Ref<RunWorkbenchHandle>;
  userId: string;
  problem: ProblemDetail;
  source: string;
  disabled: boolean;
  showSubmissionFirst: () => boolean;
  renderSubmission: (controls: SubmissionControls) => ReactNode;
  /** 宽屏内的结果独立滚动，窄屏跟随作答区滚动。 */
  wide?: boolean;
  dock?: { collapsed: boolean; onCollapsedChange: (collapsed: boolean) => void };
}) {
  const client = useQueryClient();
  const [tab, setTab] = useState(() => (showSubmissionFirst() ? 'submission' : 'input'));
  const samples: RunCase[] = problem.samples.map((sample) => ({
    key: `sample-${sample.ordinal}`,
    name: `样例 ${sample.ordinal}`,
    input: sample.input,
    expected: sample.output,
  }));
  const [custom, setCustom] = useState('');
  const [caseKey, setCaseKey] = useState(() => samples[0]?.key ?? CUSTOM);
  const [replaceCustom, setReplaceCustom] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [resultKey, setResultKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const resultSelectionEdited = useRef(false);
  const customEditor = useRef<ComponentRef<typeof TextEditor>>(null);
  const selectedCase = useRef<HTMLButtonElement>(null);
  const focusInputAfterSwitch = useRef(false);
  const runHelp = useId();
  const consoleBody = useId();
  const collapsed = dock?.collapsed === true;
  const [wasDisabled, setWasDisabled] = useState(disabled);
  if (wasDisabled !== disabled) {
    setWasDisabled(disabled);
    if (disabled) {
      setBusy(false);
      setAttempt(null);
      setOutcomes({});
      setError('');
      setReplaceCustom(null);
    }
  }
  useEffect(() => {
    const invalidate = () => {
      sequence.current += 1;
      active.current?.abort();
      active.current = null;
    };
    if (disabled) invalidate();
    return invalidate;
  }, [disabled]);
  const body = cn('px-3 pb-3 @md/console:px-4', wide && 'min-h-0 flex-1 overflow-y-auto');
  const inputLarge = new TextEncoder().encode(custom).length > 65536;
  const invalidSource = !source.trim() || new TextEncoder().encode(source).length > 262144;
  const sample = samples.find((item) => item.key === caseKey);
  const selectedCaseKey = sample?.key ?? CUSTOM;
  useEffect(() => {
    if (tab !== 'input' || !focusInputAfterSwitch.current) return;
    focusInputAfterSwitch.current = false;
    const target = selectedCaseKey === CUSTOM ? customEditor.current : selectedCase.current;
    target?.focus();
  }, [tab, selectedCaseKey]);
  const includesCustom = custom !== '' || samples.length === 0;
  const runScope =
    samples.length === 0
      ? '运行自定义输入'
      : includesCustom
        ? '运行全部样例与自定义输入'
        : '运行全部样例';
  function expandConsole() {
    if (collapsed) dock?.onCollapsedChange(false);
  }
  const sameUser = () => {
    const session = client.getQueryData<AuthSessionData>(authKeys.session());
    return (
      session?.authenticated &&
      session.user.id === userId &&
      session.user.status === 'ACTIVE' &&
      !session.user.passwordChangeRequired
    );
  };
  // 运行一次跑全部样例；自定义输入写了内容才一起跑（题目没有样例时也跑它，哪怕是空输入）。
  function runCases(): RunCase[] {
    const own = { key: CUSTOM, name: '自定义', input: custom };
    return includesCustom ? [...samples, own] : samples;
  }
  async function run() {
    const language = problemLanguage(problem);
    if (!language || active.current || disabled || inputLarge || invalidSource || !sameUser())
      return;
    const controller = new AbortController();
    active.current = controller;
    const current = ++sequence.current;
    const cases = runCases();
    resultSelectionEdited.current = false;
    setAttempt({
      source,
      custom,
      cases,
      started: new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      languageName: language.displayName,
    });
    setOutcomes({});
    setResultKey(
      cases.find((item) => item.key === selectedCaseKey)?.key ?? cases[0]?.key ?? CUSTOM,
    );
    setError('');
    setBusy(true);
    setTab('run');
    expandConsole();
    let firstFailure: string | undefined;
    try {
      // 服务端每个账号同时只受理一次运行，所以逐个发。
      for (const item of cases) {
        const value = await createCustomRun(
          { problemId: problem.problemId, languageId: language.id, source, inputText: item.input },
          userId,
          controller.signal,
        );
        if (current !== sequence.current || !sameUser()) return;
        const verdict = caseVerdict(value, item.expected);
        setOutcomes((previous) => ({ ...previous, [item.key]: { value, verdict } }));
        if (failed(verdict)) firstFailure ??= item.key;
        // 编译错误与输入无关，后面的用例不用再跑。
        if (verdict === 'CE') break;
      }
      if (firstFailure && !resultSelectionEdited.current) setResultKey(firstFailure);
    } catch (cause) {
      if (current === sequence.current && sameUser()) {
        setError(
          cause instanceof ApiError && ['network', 'timeout', 'aborted'].includes(cause.kind)
            ? '本次运行结果未能确认，请稍后手动重试。'
            : cause instanceof ApiError && cause.retryAfterNs !== undefined
              ? `${cause.message} 请在 ${Number((cause.retryAfterNs + 999999999n) / 1000000000n)} 秒后重试。`
              : cause instanceof Error
                ? cause.message
                : '运行失败，请稍后重试。',
        );
        if (
          cause instanceof ApiError &&
          ([401, 403].includes(cause.status ?? 0) || cause.code === 'SESSION_CHANGED')
        )
          void client.invalidateQueries({ queryKey: authKeys.session() });
      }
    } finally {
      if (current === sequence.current) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  const blocked = disabled
    ? '当前题目或登录状态尚不可运行。'
    : invalidSource
      ? '请输入非空代码，最多 256 KiB。'
      : inputLarge
        ? '自定义输入超过 64 KiB，请缩减后运行。'
        : undefined;
  const runDisabled = busy || blocked !== undefined;
  const excludesEmptyCustom = selectedCaseKey === CUSTOM && !includesCustom;
  const scopeDescription = excludesEmptyCustom
    ? '自定义输入为空，运行将执行全部样例。'
    : `${runScope}。`;
  const scopeLabel = samples.length
    ? `${samples.length} 个样例${includesCustom ? ' + 自定义' : ''}`
    : '自定义输入';
  // ⌘/Ctrl + Enter 运行：在代码编辑器里也能直接按，不用把手离开键盘。
  useModEnter(false, () => {
    if (!runDisabled) void run();
  });
  function showInput(key: string) {
    focusInputAfterSwitch.current = tab !== 'input' || key !== selectedCaseKey;
    setCaseKey(key);
    setTab('input');
  }

  // 题面入口只改变选中的样例。不复制到自定义输入，也不触发运行或正式提交。
  useImperativeHandle(ref, () => ({
    selectSample(ordinal) {
      if (disabled || !problem.samples.some((item) => item.ordinal === ordinal)) return;
      expandConsole();
      showInput('sample-' + ordinal);
      // 已选中同一组样例时，面板可能刚从隐藏状态恢复。
      if (!focusInputAfterSwitch.current) {
        window.requestAnimationFrame(() => selectedCase.current?.focus());
      }
    },
  }));

  // 写过的自定义输入被覆盖或清空前要确认。
  function writeCustom(value: string) {
    if (disabled) return;
    if (custom !== '' && custom !== value) setReplaceCustom(value);
    else {
      setCustom(value);
      showInput(CUSTOM);
    }
  }
  return renderSubmission({
    onSubmissionStart: () => {
      setTab('submission');
      expandConsole();
    },
    runControl: (
      <Button
        variant="outline"
        className="gap-1 px-1.5 @md/console:px-2.5 [&_svg]:hidden [&_svg]:size-3.5 @sm/console:[&_svg]:block"
        disabled={runDisabled}
        onClick={() => void run()}
        aria-label={busy && !disabled ? '正在运行…' : undefined}
        aria-busy={busy || undefined}
        aria-describedby={runHelp}
        aria-keyshortcuts="Meta+Enter Control+Enter"
        title={`${runScope}（${modKey} Enter）`}
      >
        {busy && !disabled ? (
          <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
        ) : (
          <Play aria-hidden="true" />
        )}
        运行
      </Button>
    ),
    className: wide
      ? 'flex max-h-none min-h-0 flex-1 flex-col overflow-hidden p-0'
      : 'max-h-none overflow-visible p-0',
    renderResults: (submission, actions) => (
      <>
        <Tabs
          value={tab}
          onValueChange={(value) => {
            setTab(String(value));
            expandConsole();
          }}
          className={cn('min-w-0', '@container/console', wide && 'min-h-0 flex-1')}
        >
          <div className="border-border bg-muted flex min-h-10 shrink-0 flex-wrap items-center gap-x-1 border-b px-2 py-0.5 @md/console:gap-x-2 @md/console:px-3">
            <TabsList
              aria-label="测试与提交"
              variant="line"
              className="w-auto min-w-0 flex-nowrap justify-start gap-0 p-0"
            >
              <TabsTrigger
                value="input"
                onClick={tab === 'input' ? expandConsole : undefined}
                className={cn('flex-none', consoleTabClass)}
              >
                测试用例
              </TabsTrigger>
              <TabsTrigger
                value="run"
                onClick={tab === 'run' ? expandConsole : undefined}
                className={cn('flex-none', consoleTabClass)}
              >
                运行结果
              </TabsTrigger>
              <TabsTrigger
                value="submission"
                onClick={tab === 'submission' ? expandConsole : undefined}
                className={cn('flex-none', consoleTabClass)}
              >
                提交结果
              </TabsTrigger>
            </TabsList>
            <div className="ml-auto flex min-w-0 items-center gap-1 @md/console:gap-2">
              <span
                aria-hidden="true"
                className={cn(
                  'text-foreground/75 hidden text-xs tabular-nums @lg/console:inline',
                  busy && 'invisible',
                )}
              >
                {scopeLabel}
              </span>
              {actions}
              {dock ? (
                <Button
                  aria-expanded={!collapsed}
                  aria-controls={consoleBody}
                  onClick={() => dock.onCollapsedChange(!collapsed)}
                  aria-label={collapsed ? '展开测试区' : '收起测试区'}
                  title={collapsed ? '展开测试区' : '收起测试区'}
                  variant="ghost"
                  size="icon"
                >
                  {collapsed ? (
                    <ChevronUp aria-hidden="true" />
                  ) : (
                    <ChevronDown aria-hidden="true" />
                  )}
                </Button>
              ) : null}
            </div>
          </div>
          <div
            id={consoleBody}
            hidden={collapsed}
            inert={collapsed}
            className={collapsed ? 'hidden' : wide ? 'flex min-h-0 flex-1 flex-col' : undefined}
          >
            <p
              id={runHelp}
              className={cn(
                'px-3 pt-2 text-xs @md/console:px-4',
                blocked ? 'text-secondary-foreground' : 'text-muted-foreground',
                !blocked && (tab !== 'input' || !excludesEmptyCustom) && 'sr-only',
              )}
            >
              {blocked ?? scopeDescription}
            </p>
            {!busy && !blocked && !(tab === 'input' && excludesEmptyCustom) ? (
              <p
                className="text-muted-foreground px-3 pt-2 text-xs tabular-nums @lg/console:hidden"
                aria-hidden="true"
              >
                {scopeLabel}
              </p>
            ) : null}
            <TabsContent
              value="input"
              className={cn('min-h-0 min-w-0 text-sm', 'space-y-2.5 pt-3', body)}
            >
              <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                <div
                  role="group"
                  aria-label="选择测试用例"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {samples.map((item) => (
                    <Button
                      key={item.key}
                      ref={selectedCaseKey === item.key ? selectedCase : undefined}
                      onClick={() => setCaseKey(item.key)}
                      aria-pressed={selectedCaseKey === item.key}
                      variant="ghost"
                      className={cn(
                        'aria-pressed:bg-muted aria-pressed:font-semibold forced-colors:aria-pressed:outline',
                        casePillClass,
                      )}
                    >
                      {item.name}
                    </Button>
                  ))}
                  <Button
                    onClick={() => setCaseKey(CUSTOM)}
                    aria-pressed={selectedCaseKey === CUSTOM}
                    variant="ghost"
                    className={cn(
                      'aria-pressed:bg-muted aria-pressed:font-semibold forced-colors:aria-pressed:outline',
                      casePillClass,
                    )}
                  >
                    自定义
                  </Button>
                </div>
                {sample ? (
                  <Button
                    variant="ghost"
                    className="text-muted-foreground"
                    disabled={disabled}
                    onClick={() => writeCustom(sample.input)}
                  >
                    复制到自定义
                  </Button>
                ) : null}
              </div>
              {sample ? (
                <div className={comparisonClass}>
                  <OutputView label="输入" text={sample.input} editorLabel={`${sample.name}输入`} />
                  <OutputView label="预期输出" text={sample.expected ?? ''} />
                </div>
              ) : (
                <section aria-label="自定义输入" className="bg-muted min-w-0 rounded-md">
                  <div className="flex min-h-8 items-center justify-between gap-2 px-3 py-1">
                    <span className="text-secondary-foreground text-xs">标准输入</span>
                    <Button
                      variant="ghost"
                      className="text-foreground/75 -mr-2"
                      disabled={disabled || !custom}
                      onClick={() => writeCustom('')}
                    >
                      清空
                    </Button>
                  </div>
                  <TextEditor
                    ref={customEditor}
                    value={custom}
                    onChange={setCustom}
                    readOnly={disabled}
                    language="plain"
                    size="auto"
                    appearance="bare"
                    placeholder="输入要传给程序的内容"
                    aria-label="自定义输入数据"
                  />
                </section>
              )}
            </TabsContent>
            <TabsContent
              value="run"
              className={cn('min-h-0 min-w-0 text-sm', 'space-y-3 pt-3', body)}
            >
              {disabled ? (
                <p className="text-muted-foreground">
                  登录或题目状态暂时无法确认，运行结果已隐藏。
                </p>
              ) : attempt ? (
                <RunReport
                  attempt={attempt}
                  outcomes={outcomes}
                  busy={busy}
                  error={error}
                  selected={resultKey}
                  onSelect={(key) => {
                    resultSelectionEdited.current = true;
                    setResultKey(key);
                  }}
                  onShowInput={(key) =>
                    showInput(
                      key === CUSTOM || samples.some((item) => item.key === key)
                        ? key
                        : (samples[0]?.key ?? CUSTOM),
                    )
                  }
                  stale={source !== attempt.source || custom !== attempt.custom}
                />
              ) : (
                <p className="text-muted-foreground">尚未运行</p>
              )}
            </TabsContent>
            <TabsContent value="submission" className={cn('min-h-0 min-w-0 text-sm', 'pt-3', body)}>
              {submission}
            </TabsContent>
          </div>
        </Tabs>
        <Dialog
          open={replaceCustom !== null && !disabled}
          onOpenChange={(open) => {
            if (!open) setReplaceCustom(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {replaceCustom === '' ? '清空自定义输入？' : '替换自定义输入？'}
              </DialogTitle>
              <DialogDescription>需要保留当前输入时，请先取消并复制备份。</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setReplaceCustom(null)} size="lg">
                取消
              </Button>
              <Button
                onClick={() => {
                  if (replaceCustom !== null && !disabled) {
                    setCustom(replaceCustom);
                    showInput(CUSTOM);
                  }
                  setReplaceCustom(null);
                }}
                size="lg"
              >
                {replaceCustom === '' ? '确认清空' : '确认替换'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    ),
  });
}

// 一次运行的结果：先一句总结，再按用例切换查看输入、实际输出与预期输出。
function RunReport({
  attempt,
  outcomes,
  busy,
  error,
  selected,
  onSelect,
  onShowInput,
  stale,
}: {
  attempt: Attempt;
  outcomes: Record<string, Outcome>;
  busy: boolean;
  error: string;
  selected: string;
  onSelect: (key: string) => void;
  onShowInput: (key: string) => void;
  stale: boolean;
}) {
  const compile = Object.values(outcomes).find((outcome) => outcome.verdict === 'CE');
  const checked = attempt.cases.filter((item) => item.expected !== undefined);
  const passed = checked.filter((item) => outcomes[item.key]?.verdict === 'AC').length;
  const done = attempt.cases.filter((item) => outcomes[item.key]).length;
  const anyFailed = Object.values(outcomes).some((outcome) => failed(outcome.verdict));
  const current = attempt.cases.find((item) => item.key === selected) ?? attempt.cases[0];
  const firstVerdict = outcomes[attempt.cases[0]?.key ?? '']?.verdict;
  const customVerdict = outcomes[CUSTOM]?.verdict;
  const running = busy ? attempt.cases[done] : undefined;
  const summary = error
    ? '运行未完成'
    : compile
      ? '编译错误'
      : busy
        ? `正在运行 ${running?.name ?? ''}`.trim()
        : checked.length === 0
          ? caseLabels[firstVerdict ?? 'RAN']
          : passed === checked.length
            ? '样例全部通过'
            : `样例通过 ${passed} / ${checked.length}`;
  const hasProblem = error || compile || (!busy && (anyFailed || passed < checked.length));
  const SummaryIcon = busy ? LoaderCircle : hasProblem ? CircleAlert : Check;
  return (
    <section aria-label="自定义运行结果" className="space-y-2.5">
      <div className="bg-muted flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2">
        <p
          role="status"
          className={cn(
            'flex min-w-0 items-center gap-2 text-sm font-semibold',
            busy
              ? 'text-secondary-foreground'
              : hasProblem
                ? 'text-destructive'
                : 'text-emerald-700 dark:text-emerald-400',
          )}
        >
          <SummaryIcon
            aria-hidden="true"
            className={cn('size-4 shrink-0', busy && 'animate-spin motion-reduce:animate-none')}
          />
          <span>{summary}</span>
          {busy ? (
            <span className="text-foreground/75 text-xs tabular-nums">
              {Math.min(done + 1, attempt.cases.length)} / {attempt.cases.length}
            </span>
          ) : null}
        </p>
        {!busy && !error && checked.length > 0 && customVerdict && failed(customVerdict) ? (
          <span className="text-destructive text-xs">自定义 · {caseLabels[customVerdict]}</span>
        ) : null}
        <span className="text-foreground/75 ml-auto min-w-0 text-xs tabular-nums">
          {attempt.languageName} · {attempt.started}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-secondary-foreground wrap-anywhere">
          {error}
        </p>
      ) : null}
      {stale ? (
        <p className="text-muted-foreground text-xs">代码或输入已修改，这些修改尚未运行。</p>
      ) : null}
      {compile ? (
        <OutputView label="编译诊断" text={compile.value.compileDiagnostic ?? ''} />
      ) : (
        <>
          {attempt.cases.length > 1 ? (
            <div
              role="group"
              aria-label="按用例查看结果"
              className="flex flex-wrap items-center gap-1.5"
            >
              {attempt.cases.map((item) => {
                const outcome = outcomes[item.key];
                const isRunning = running?.key === item.key;
                const verdict = outcome?.verdict;
                const isFailure = verdict !== undefined && failed(verdict);
                const Icon = isRunning
                  ? Clock3
                  : isFailure
                    ? X
                    : verdict === 'AC'
                      ? Check
                      : verdict
                        ? CircleDot
                        : Minus;
                return (
                  <Button
                    key={item.key}
                    onClick={() => onSelect(item.key)}
                    aria-pressed={current?.key === item.key}
                    variant="ghost"
                    className={cn(
                      'aria-pressed:bg-muted aria-pressed:font-semibold forced-colors:aria-pressed:outline',
                      casePillClass,
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <Icon
                        aria-hidden="true"
                        className={cn(
                          'size-3.5 shrink-0',
                          isFailure
                            ? 'text-destructive'
                            : verdict === 'AC'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-muted-foreground',
                        )}
                      />
                      {item.name}
                      <span className="sr-only">
                        （{verdict ? caseLabels[verdict] : isRunning ? '运行中' : '尚未运行'}）
                      </span>
                    </span>
                  </Button>
                );
              })}
            </div>
          ) : null}
          {current ? (
            <CaseResult
              item={current}
              outcome={outcomes[current.key]}
              running={running?.key === current.key}
              onShowInput={() => onShowInput(current.key)}
            />
          ) : null}
        </>
      )}
    </section>
  );
}

function CaseResult({
  item,
  outcome,
  running,
  onShowInput,
}: {
  item: RunCase;
  outcome: Outcome | undefined;
  running: boolean;
  onShowInput: () => void;
}) {
  if (!outcome) {
    return (
      <p className="text-muted-foreground">
        {running ? '等待程序输出…' : `${item.name}尚未运行。`}
      </p>
    );
  }
  const { value, verdict } = outcome;
  return (
    <section aria-label={`${item.name}结果`} className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Badge
            variant={failed(verdict) ? 'destructive' : verdict === 'AC' ? 'success' : 'secondary'}
          >
            {verdict === 'RAN' || verdict === 'UNCHECKED'
              ? caseLabels[verdict]
              : `${verdict} · ${caseLabels[verdict]}`}
          </Badge>
          <p className="text-foreground/75 text-xs tabular-nums">
            {value.cpuNs !== undefined && value.memoryBytes !== undefined ? (
              <span className="text-secondary-foreground">
                CPU {value.cpuNs / 1000000} ms · 内存 {value.memoryBytes / 1024} KiB{' '}
              </span>
            ) : null}
            （限制 {value.effectiveLimits.cpuNs / 1000000} ms ·{' '}
            {value.effectiveLimits.memoryBytes / 1048576} MiB）
          </p>
        </div>
        <Button variant="ghost" onClick={onShowInput}>
          <ArrowLeft aria-hidden="true" />
          {item.key === CUSTOM ? '编辑自定义输入' : '查看测试用例'}
        </Button>
      </div>
      <div className={comparisonClass}>
        <OutputView
          label="实际输出"
          text={value.stdout?.text ?? ''}
          truncated={value.stdout?.truncated}
        />
        {item.expected !== undefined ? (
          <OutputView label="预期输出" text={item.expected} />
        ) : (
          <OutputView label="输入" text={item.input} />
        )}
      </div>
      {item.expected !== undefined ? (
        <details className="border-border border-t pt-2">
          <summary className="text-muted-foreground focus-visible:outline-ring my-1 w-fit cursor-pointer rounded-md text-xs focus-visible:outline-2">
            本次运行的输入
          </summary>
          <OutputView label="输入" text={item.input} />
        </details>
      ) : null}
      {value.stderr?.text || value.stderr?.truncated ? (
        <OutputView label="错误输出" text={value.stderr.text} truncated={value.stderr.truncated} />
      ) : null}
    </section>
  );
}

function OutputView({
  label,
  editorLabel = label,
  text,
  truncated,
}: {
  label: string;
  editorLabel?: string;
  text: string;
  truncated?: boolean | undefined;
}) {
  return (
    <section aria-label={label} className="bg-muted min-w-0 overflow-hidden rounded-md">
      <div className="flex min-h-8 flex-wrap items-center gap-1 px-3 py-0.5">
        <span className="text-secondary-foreground min-w-0 text-xs font-semibold wrap-anywhere">
          {label}
        </span>
        {truncated ? <span className="text-foreground/75 text-xs">已截断</span> : null}
        {text ? (
          <div className="ml-auto">
            <CopyButton compact value={text} label={`复制${editorLabel}`} />
          </div>
        ) : null}
      </div>
      {text ? (
        <TextEditor
          value={text}
          onChange={() => undefined}
          readOnly
          language="plain"
          size="auto"
          appearance="bare"
          aria-label={editorLabel}
        />
      ) : (
        <p className="text-foreground/75 px-3 pb-3 text-xs">无{label}</p>
      )}
    </section>
  );
}
