import {
  Button,
  ButtonGroup,
  Chip,
  cn,
  Dropdown,
  Modal,
  Tabs,
  Tooltip,
  Typography,
} from '@heroui/react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleDot,
  Clock3,
  FileCode2,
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
  useMemo,
  useRef,
  useState,
} from 'react';

import { CopyButton } from '@/components/copy-button';
import { TextEditor } from '@/components/editors/text-editor';
import { authKeys } from '@/features/auth/api/session-query';
import { editorSyntax, problemLanguage } from '@/features/languages/language';
import type { AuthSessionData, CustomRunData, ProblemDetail } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { modKey, useModEnter } from '@/lib/use-mod-enter';
import { verdictLabels } from '@/lib/verdict-labels';

import { createCustomRun } from './custom-run-api';
import { CUSTOM, inputsChanged, type RunCase, runPlan, type RunScope } from './run-plan';
import { type CaseVerdict, caseVerdict } from './sample-check';

// 判定名称与正式提交同一套；只有自测才有的两种结论另起名字。
const caseLabels: Record<CaseVerdict, string> = {
  ...verdictLabels,
  RAN: '运行完成',
  UNCHECKED: '运行完成（输出过长，未比对）',
};
type Outcome = { value: CustomRunData; verdict: CaseVerdict };
type Attempt = {
  source: string;
  scope: RunScope;
  scopeLabel: string;
  languageId: string;
  cases: RunCase[];
  started: string;
  /** 运行时用的语言显示名，结果头部照它标出。 */
  languageName: string;
};
const consoleTabClass = 'w-auto flex-none whitespace-nowrap';
const casePillClass =
  'aria-pressed:bg-default aria-pressed:font-semibold forced-colors:aria-pressed:outline';
const comparisonClass =
  'border-border divide-border bg-surface-secondary rounded-md grid min-w-0 grid-cols-2 divide-x overflow-hidden border [&>section]:rounded-none';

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
  const samples = useMemo<RunCase[]>(
    () =>
      problem.samples.map((sample) => ({
        key: `sample-${sample.ordinal}`,
        name: `样例 ${sample.ordinal}`,
        input: sample.input,
        expected: sample.output,
      })),
    [problem.samples],
  );
  const [custom, setCustom] = useState('');
  const [caseKey, setCaseKey] = useState(() => samples[0]?.key ?? CUSTOM);
  const [scope, setScope] = useState<RunScope>('all');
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
  // 快速切换时旧面板可能还在等待入场动画结束。立即隐藏它，避免同时读到两份预期输出。
  const body = cn(
    'px-3 pb-3 data-exiting:hidden @md/console:px-4',
    wide && 'min-h-0 flex-1 overflow-y-auto',
  );
  const invalidSource = !source.trim() || new TextEncoder().encode(source).length > 262144;
  const plan = useMemo(
    () => runPlan(samples, custom, caseKey, scope),
    [samples, custom, caseKey, scope],
  );
  const sample = plan.sample;
  const selectedCaseKey = plan.current.key;
  useEffect(() => {
    if (tab !== 'input' || !focusInputAfterSwitch.current) return;
    focusInputAfterSwitch.current = false;
    const target = selectedCaseKey === CUSTOM ? customEditor.current : selectedCase.current;
    target?.focus();
  }, [tab, selectedCaseKey]);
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
  async function run() {
    const language = problemLanguage(problem);
    if (!language || active.current || runDisabled || !sameUser()) return;
    const controller = new AbortController();
    active.current = controller;
    const current = ++sequence.current;
    const cases = plan.cases;
    resultSelectionEdited.current = false;
    setAttempt({
      source,
      scope,
      scopeLabel: plan.label,
      languageId: language.id,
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
      : plan.tooLarge
        ? `${plan.tooLarge.name}输入超过 64 KiB，请缩减或切换运行范围。`
        : undefined;
  const runDisabled = busy || blocked !== undefined;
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
      <ButtonGroup variant="outline" aria-label="自测" className="@max-sm/console:mr-auto">
        <Tooltip delay={500} closeDelay={0}>
          <Button
            variant="outline"
            size="sm"
            className="@max-sm/console:[&_svg]:hidden"
            isDisabled={runDisabled}
            onPress={() => void run()}
            aria-label={busy && !disabled ? '正在运行…' : '运行'}
            isPending={busy}
            aria-describedby={runHelp}
            aria-keyshortcuts="Meta+Enter Control+Enter"
          >
            {busy && !disabled ? (
              <LoaderCircle
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : (
              <Play aria-hidden="true" />
            )}
            运行
            {!samples.length ? <span>自定义</span> : null}
          </Button>
          <Tooltip.Content>{`${plan.description}（${modKey} Enter）`}</Tooltip.Content>
        </Tooltip>
        {samples.length ? (
          <Dropdown>
            <Button
              variant="outline"
              isDisabled={busy || disabled}
              aria-label={`运行范围，${plan.label}`}
              size="sm"
              className="min-w-0 tabular-nums"
            >
              <ButtonGroup.Separator />
              <span className="min-w-0 truncate">{plan.label}</span>
              <ChevronDown aria-hidden="true" />
            </Button>
            <Dropdown.Popover placement="bottom end" className="max-h-[50dvh] min-w-44">
              <Dropdown.Menu
                aria-label="运行范围"
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[scope === 'all' ? 'all' : selectedCaseKey]}
                onSelectionChange={(keys) => {
                  if (keys === 'all') return;
                  const key = [...keys][0];
                  if (typeof key !== 'string') return;
                  setScope(key === 'all' ? 'all' : 'current');
                  if (key !== 'all') setCaseKey(key);
                }}
              >
                <Dropdown.Item id="all" textValue={plan.allLabel}>
                  <Dropdown.ItemIndicator />
                  {plan.allLabel}
                </Dropdown.Item>
                {samples.map((item) => (
                  <Dropdown.Item key={item.key} id={item.key} textValue={`仅${item.name}`}>
                    <Dropdown.ItemIndicator />仅{item.name}
                  </Dropdown.Item>
                ))}
                <Dropdown.Item id={CUSTOM} textValue="仅自定义输入">
                  <Dropdown.ItemIndicator />
                  仅自定义输入{custom === '' ? '（空）' : ''}
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        ) : null}
      </ButtonGroup>
    ),
    className: wide
      ? 'flex max-h-none min-h-0 flex-1 flex-col overflow-hidden p-0'
      : 'max-h-none overflow-visible p-0',
    renderResults: (submission, actions) => (
      <>
        <Tabs
          selectedKey={tab}
          onSelectionChange={(value) => {
            setTab(String(value));
            expandConsole();
          }}
          className={cn('min-w-0', '@container/console gap-0', wide && 'min-h-0 flex-1')}
        >
          <div className="border-border bg-surface-secondary flex min-h-10 shrink-0 flex-wrap items-center gap-x-1 border-b px-2 py-0.5 @md/console:gap-x-2 @md/console:px-3">
            <Tabs.ListContainer className="max-w-full shrink-0">
              <Tabs.List aria-label="测试与提交" className="flex-nowrap justify-start">
                <Tabs.Tab id="input" onPress={expandConsole} className={consoleTabClass}>
                  测试用例
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="run" onPress={expandConsole} className={consoleTabClass}>
                  运行结果
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="submission" onPress={expandConsole} className={consoleTabClass}>
                  提交结果
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
            <div className="ml-auto flex min-w-0 items-center gap-1 @max-sm/console:w-full @max-sm/console:pb-1 @md/console:gap-2">
              {actions}
              {dock ? (
                <Tooltip delay={500} closeDelay={0}>
                  <Button
                    aria-expanded={!collapsed}
                    aria-controls={consoleBody}
                    onPress={() => dock.onCollapsedChange(!collapsed)}
                    aria-label={collapsed ? '展开测试区' : '收起测试区'}
                    variant="ghost"
                    isIconOnly
                    size="sm"
                  >
                    {collapsed ? (
                      <ChevronUp aria-hidden="true" />
                    ) : (
                      <ChevronDown aria-hidden="true" />
                    )}
                  </Button>
                  <Tooltip.Content>{collapsed ? '展开测试区' : '收起测试区'}</Tooltip.Content>
                </Tooltip>
              ) : null}
            </div>
          </div>
          <div
            id={consoleBody}
            hidden={collapsed}
            inert={collapsed}
            className={collapsed ? 'hidden' : wide ? 'flex min-h-0 flex-1 flex-col' : undefined}
          >
            <Typography
              type="body-xs"
              color={blocked ? 'default' : 'muted'}
              id={runHelp}
              className={cn('px-3 pt-2 @md/console:px-4', !blocked && 'sr-only')}
            >
              {blocked ?? plan.description}
            </Typography>
            <Tabs.Panel
              id="input"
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
                      onPress={() => setCaseKey(item.key)}
                      aria-pressed={selectedCaseKey === item.key}
                      variant="ghost"
                      size="sm"
                      className={casePillClass}
                    >
                      {item.name}
                    </Button>
                  ))}
                  <Button
                    onPress={() => setCaseKey(CUSTOM)}
                    aria-pressed={selectedCaseKey === CUSTOM}
                    variant="ghost"
                    size="sm"
                    className={casePillClass}
                  >
                    自定义
                  </Button>
                </div>
                {sample ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={disabled}
                    onPress={() => writeCustom(sample.input)}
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
                <section
                  aria-label="自定义输入"
                  className="bg-surface-secondary min-w-0 rounded-md"
                >
                  <div className="flex min-h-8 items-center justify-between gap-2 px-3 py-1">
                    <span className="text-default-foreground text-xs">标准输入</span>
                    <Button
                      variant="ghost"
                      className="text-foreground/75 -mr-2"
                      isDisabled={disabled || !custom}
                      onPress={() => writeCustom('')}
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
            </Tabs.Panel>
            <Tabs.Panel id="run" className={cn('min-h-0 min-w-0 text-sm', 'space-y-3 pt-3', body)}>
              {disabled ? (
                <Typography type="body-sm" color="muted">
                  登录或题目状态暂时无法确认，运行结果已隐藏。
                </Typography>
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
                  stale={source !== attempt.source || inputsChanged(attempt, samples, custom)}
                />
              ) : (
                <Typography type="body-sm" color="muted">
                  尚未运行
                </Typography>
              )}
            </Tabs.Panel>
            <Tabs.Panel id="submission" className={cn('min-h-0 min-w-0 text-sm', 'pt-3', body)}>
              {submission}
            </Tabs.Panel>
          </div>
        </Tabs>
        <Modal.Backdrop
          isOpen={replaceCustom !== null && !disabled}
          onOpenChange={(open) => {
            if (!open) setReplaceCustom(null);
          }}
        >
          <Modal.Container>
            <Modal.Dialog className="overflow-y-auto">
              <Modal.CloseTrigger aria-label="关闭" />
              <Modal.Header>
                <Modal.Heading className="pe-6">
                  {replaceCustom === '' ? '清空自定义输入？' : '替换自定义输入？'}
                </Modal.Heading>
                <Typography type="body-sm" color="muted">
                  需要保留当前输入时，请先取消并复制备份。
                </Typography>
              </Modal.Header>
              <Modal.Footer>
                <Button variant="outline" onPress={() => setReplaceCustom(null)} size="md">
                  取消
                </Button>
                <Button
                  onPress={() => {
                    if (replaceCustom !== null && !disabled) {
                      setCustom(replaceCustom);
                      showInput(CUSTOM);
                    }
                    setReplaceCustom(null);
                  }}
                  size="md"
                >
                  {replaceCustom === '' ? '确认清空' : '确认替换'}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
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
          : attempt.scope === 'current' && current && firstVerdict
            ? `${current.name} · ${caseLabels[firstVerdict]}`
            : passed === checked.length
              ? '样例全部通过'
              : `样例通过 ${passed} / ${checked.length}`;
  const hasProblem = error || compile || (!busy && anyFailed);
  const unchecked = !busy && passed < checked.length;
  const SummaryIcon = busy
    ? LoaderCircle
    : hasProblem || unchecked
      ? CircleAlert
      : checked.length
        ? Check
        : CircleDot;
  return (
    <section aria-label="自定义运行结果" className="space-y-2.5">
      <div className="bg-surface-secondary flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2">
        <Typography
          type="body-sm"
          weight="semibold"
          role="status"
          className={cn(
            'flex min-w-0 items-center gap-2',
            busy
              ? 'text-default-foreground'
              : hasProblem
                ? 'text-danger-soft-foreground'
                : unchecked
                  ? 'text-warning-soft-foreground'
                  : checked.length
                    ? 'text-success-soft-foreground'
                    : 'text-default-foreground',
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
        </Typography>
        {!busy && !error && checked.length > 0 && customVerdict && failed(customVerdict) ? (
          <span className="text-danger-soft-foreground text-xs">
            自定义 · {caseLabels[customVerdict]}
          </span>
        ) : null}
        <span className="text-foreground/75 ml-auto min-w-0 text-xs wrap-anywhere tabular-nums">
          {attempt.scopeLabel} · {attempt.languageName} · {attempt.started}
        </span>
        <Modal>
          <Button size="sm" variant="ghost">
            <FileCode2 aria-hidden="true" />
            查看运行代码
          </Button>
          <Modal.Backdrop>
            <Modal.Container>
              <Modal.Dialog className="sm:max-w-3xl">
                <Modal.CloseTrigger aria-label="关闭运行代码" />
                <Modal.Header>
                  <Modal.Heading>本次运行代码</Modal.Heading>
                  <span className="text-muted text-sm">
                    {attempt.languageName} · {attempt.started} · 只读
                  </span>
                </Modal.Header>
                <Modal.Body>
                  <TextEditor
                    value={attempt.source}
                    onChange={() => undefined}
                    readOnly
                    language={editorSyntax(attempt.languageId)}
                    size="auto"
                    aria-label="本次运行代码"
                  />
                </Modal.Body>
                <Modal.Footer>
                  <CopyButton value={attempt.source} label="复制运行代码" />
                </Modal.Footer>
              </Modal.Dialog>
            </Modal.Container>
          </Modal.Backdrop>
        </Modal>
      </div>
      {error ? (
        <Typography type="body-sm" role="alert" className="wrap-anywhere">
          {error}
        </Typography>
      ) : null}
      {stale ? (
        <Typography type="body-sm" className="text-warning-soft-foreground">
          代码或输入已修改，这些修改尚未运行。
        </Typography>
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
                    onPress={() => onSelect(item.key)}
                    aria-pressed={current?.key === item.key}
                    variant="ghost"
                    size="sm"
                    className={casePillClass}
                  >
                    <span className="flex items-center gap-1.5">
                      <Icon
                        aria-hidden="true"
                        className={cn(
                          'size-3.5 shrink-0',
                          isFailure
                            ? 'text-danger-soft-foreground'
                            : verdict === 'AC'
                              ? 'text-success-soft-foreground'
                              : 'text-muted',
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
      <Typography type="body-sm" color="muted">
        {running ? '等待程序输出…' : `${item.name}尚未运行。`}
      </Typography>
    );
  }
  const { value, verdict } = outcome;
  return (
    <section aria-label={`${item.name}结果`} className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Chip
            size="sm"
            variant="soft"
            color={
              failed(verdict)
                ? 'danger'
                : verdict === 'AC'
                  ? 'success'
                  : verdict === 'UNCHECKED'
                    ? 'warning'
                    : 'default'
            }
          >
            {verdict === 'RAN' || verdict === 'UNCHECKED'
              ? caseLabels[verdict]
              : `${verdict} · ${caseLabels[verdict]}`}
          </Chip>
          <Typography type="body-xs" color="muted" className="tabular-nums">
            {value.cpuNs !== undefined && value.memoryBytes !== undefined ? (
              <span className="text-default-foreground">
                CPU {value.cpuNs / 1000000} ms · 内存 {value.memoryBytes / 1024} KiB{' '}
              </span>
            ) : null}
            （限制 {value.effectiveLimits.cpuNs / 1000000} ms ·{' '}
            {value.effectiveLimits.memoryBytes / 1048576} MiB）
          </Typography>
        </div>
        <Button variant="ghost" onPress={onShowInput}>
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
          <summary className="text-muted focus-visible:outline-focus my-1 w-fit cursor-pointer rounded-md text-xs focus-visible:outline-2">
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
    <section aria-label={label} className="bg-surface-secondary min-w-0 overflow-hidden rounded-md">
      <div className="flex min-h-8 flex-wrap items-center gap-1 px-3 py-0.5">
        <span className="text-default-foreground min-w-0 text-xs font-semibold wrap-anywhere">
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
        <Typography type="body-xs" color="muted" className="px-3 pb-3">
          无{label}
        </Typography>
      )}
    </section>
  );
}
