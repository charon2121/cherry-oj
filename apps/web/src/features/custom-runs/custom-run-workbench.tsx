import {
  Button,
  ButtonGroup,
  Chip,
  cn,
  Disclosure,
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
  CopyPlus,
  FileCode2,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Minus,
  Play,
  X,
} from 'lucide-react';
import {
  type ComponentRef,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import { CopyButton } from '@/components/copy-button';
import { TextEditor, type TextEditorProps } from '@/components/editors/text-editor';
import { authKeys } from '@/features/auth/api/session-query';
import { editorSyntax, problemLanguage } from '@/features/languages/language';
import { formatCpu, formatMemory } from '@/features/submissions/submission-result';
import type { AuthSessionData, CustomRunData, ProblemDetail } from '@/generated/api';
import { answerSourceError } from '@/lib/answer-source';
import { ApiError } from '@/lib/api/api-client';
import { modKey, useModEnter } from '@/lib/use-mod-enter';
import { verdictLabels } from '@/lib/verdict-labels';

import { CaseStrip } from './case-strip';
import { createCustomRun } from './custom-run-api';
import { CUSTOM, inputsChanged, type RunCase, runPlan, type RunScope } from './run-plan';
import { type CaseVerdict, caseVerdict, firstTokenDifference } from './sample-check';
import type { useRunInputs } from './use-run-inputs';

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
const consoleTabClass =
  'whitespace-nowrap max-lg:flex-1 lg:w-auto lg:flex-none @max-[26rem]/console:px-2';
const comparisonClass =
  'border-separator divide-separator bg-surface-secondary rounded-lg grid min-w-0 grid-cols-1 divide-y @min-[26rem]/console:grid-cols-2 @min-[26rem]/console:divide-y-0 @min-[26rem]/console:divide-x overflow-hidden border [&>section]:rounded-none';

// 只滚动当前用例所在的横向列表，避免带动外层页面或抢走代码焦点。
function useCaseScroll(key: string | undefined, visible = true) {
  const selected = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = selected.current;
    const strip = button?.parentElement;
    if (!visible || !button || !strip) return;
    const reveal = () => {
      const { left, right } = button.getBoundingClientRect();
      const bounds = strip.getBoundingClientRect();
      // 将选中的标签移出两侧淡出的区域。
      if (left < bounds.left + 14 || right > bounds.right - 14) {
        strip.scrollLeft += (left + right - bounds.left - bounds.right) / 2;
      }
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [key, visible]);
  return selected;
}

// 连续运行或提交时，结果标签可能一直处于选中状态，主动回到本次摘要。
function useResultPanel() {
  const ref = useRef<HTMLDivElement>(null);
  function resetScroll() {
    if (ref.current) ref.current.scrollTop = 0;
  }
  return { ref, resetScroll };
}

function failed(verdict: CaseVerdict) {
  return verdict !== 'AC' && verdict !== 'RAN' && verdict !== 'UNCHECKED';
}

type SubmissionControls = {
  onSubmissionStart: () => void;
  runControl: ReactNode;
  className: string | undefined;
  renderResults: (submission: ReactNode, actions: ReactNode, feedback: ReactNode) => ReactNode;
};

export type RunWorkbenchHandle = {
  showSubmission: () => void;
  selectSample: (ordinal: number) => void;
};

export function CustomRunWorkbench({
  ref,
  shortcutScope,
  userId,
  inputs,
  problem,
  source,
  disabled,
  showSubmissionFirst,
  renderSubmission,
  wide = false,
  actionsTarget,
  onReveal,
  onResultView,
  dock,
}: {
  ref?: Ref<RunWorkbenchHandle>;
  inputs: ReturnType<typeof useRunInputs>;
  shortcutScope: RefObject<HTMLElement | null>;
  userId: string;
  problem: ProblemDetail;
  source: string;
  disabled: boolean;
  showSubmissionFirst: () => boolean;
  renderSubmission: (controls: SubmissionControls) => ReactNode;
  actionsTarget?: HTMLDivElement | null;
  onReveal?: () => void;
  onResultView?: (active: boolean) => void;
  wide?: boolean;
  dock?: {
    collapsed: boolean;
    full: boolean;
    short: boolean;
    toggle: Ref<HTMLButtonElement>;
    reveal: () => void;
    onToggle: () => void;
    onReturnToCode: () => void;
    onMaximize: () => void;
  };
}) {
  const client = useQueryClient();
  const [tab, setTab] = useState(() => (showSubmissionFirst() ? 'submission' : 'input'));
  useLayoutEffect(() => {
    onResultView?.(tab !== 'input');
  }, [tab, onResultView]);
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
  const { custom, setCustom, caseKey, setCaseKey, scope, setScope } = inputs;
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
    'min-h-0 flex-1 overflow-y-auto',
  );
  const plan = useMemo(
    () => runPlan(samples, custom, caseKey, scope),
    [samples, custom, caseKey, scope],
  );
  const sample = plan.sample;
  const selectedCaseKey = plan.current.key;
  const selectedCase = useCaseScroll(selectedCaseKey, tab === 'input' && !collapsed);
  const tabs = useRef<HTMLDivElement>(null);
  // 极短窗口中，快捷键可能隐藏刚才持有焦点的编辑器。
  useLayoutEffect(() => {
    if (
      !dock?.full ||
      (document.activeElement !== document.body && !document.activeElement?.closest('[hidden]'))
    )
      return;
    tabs.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }, [dock?.full]);
  const reportPanel = useResultPanel();
  const submissionPanel = useResultPanel();
  const toggleLabel = collapsed ? '展开测试区' : dock?.short ? '返回代码' : '收起测试区';
  useEffect(() => {
    if (tab !== 'input' || !focusInputAfterSwitch.current) return;
    focusInputAfterSwitch.current = false;
    const target = selectedCaseKey === CUSTOM ? customEditor.current : selectedCase.current;
    target?.focus();
  }, [tab, selectedCaseKey, selectedCase]);
  function expandConsole() {
    onReveal?.();
    dock?.reveal();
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
    reportPanel.resetScroll();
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
    : plan.tooLarge
      ? `${plan.tooLarge.name}输入超过 64 KiB，请缩减或切换运行范围。`
      : answerSourceError(source);
  const showRunError = Boolean(blocked && (disabled || plan.tooLarge || source));
  const runDisabled = busy || blocked !== undefined;
  // ⌘/Ctrl + Enter 运行：在代码编辑器里也能直接按，不用把手离开键盘。
  useModEnter(shortcutScope, false, () => {
    if (!runDisabled) void run();
  });
  function chooseCase(key: string) {
    dock?.reveal();
    setCaseKey(key);
    setScope('current');
  }
  function showInput(key: string) {
    focusInputAfterSwitch.current = tab !== 'input' || key !== selectedCaseKey;
    chooseCase(key);
    setTab('input');
  }

  // 题面入口只改变选中的样例。不复制到自定义输入，也不触发运行或正式提交。
  const submissionTab = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ({
    showSubmission() {
      setTab('submission');
      dock?.reveal();
      window.requestAnimationFrame(() => submissionTab.current?.focus());
    },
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
  const runStatus = (
    <Typography
      type="body-xs"
      color="default"
      id={runHelp}
      className={cn('shrink-0 px-3 py-1', !showRunError && 'sr-only')}
    >
      {blocked ?? plan.description}
    </Typography>
  );
  function onSubmissionStart() {
    submissionPanel.resetScroll();
    setTab('submission');
    expandConsole();
  }
  return renderSubmission({
    onSubmissionStart,
    runControl: (
      <ButtonGroup variant="outline" aria-label="自测" className="min-w-0">
        <Tooltip delay={500} closeDelay={0}>
          <Button
            variant="outline"
            size="sm"
            className="max-[360px]:[&_svg]:hidden"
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
    className: 'flex max-h-none min-h-0 flex-1 flex-col overflow-hidden p-0',
    renderResults: (submission, actions, feedback) => (
      <>
        {actionsTarget &&
          createPortal(
            <>
              {!wide && (
                <>
                  {feedback}
                  {runStatus}
                </>
              )}
              <div className="flex min-w-0 items-center justify-between gap-2">{actions}</div>
            </>,
            actionsTarget,
          )}
        {actionsTarget === undefined && <div className="flex items-center gap-2">{actions}</div>}
        <Tabs
          variant={wide ? 'secondary' : 'primary'}
          selectedKey={tab}
          onSelectionChange={(value) => {
            setTab(String(value));
            expandConsole();
          }}
          className="@container/console relative min-h-0 min-w-0 flex-1 gap-0"
        >
          <Tabs.ListContainer
            className={cn(
              'min-w-0 shrink-0',
              wide ? 'border-separator pt-2 pl-1 @min-[26rem]/console:pl-3' : 'mx-2 mt-2',
              wide &&
                (collapsed ? 'pr-11' : dock?.short ? 'pr-24 @max-[21rem]/console:pr-11' : 'pr-19'),
            )}
          >
            <Tabs.List
              ref={tabs}
              aria-label="测试与提交"
              className="flex-nowrap justify-start max-lg:w-full"
            >
              <Tabs.Tab
                aria-label="测试用例"
                id="input"
                onPress={expandConsole}
                className={consoleTabClass}
              >
                <span>
                  <span className="lg:@max-[24rem]/console:sr-only">测试</span>用例
                </span>
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab
                aria-label="运行结果"
                id="run"
                onPress={expandConsole}
                className={consoleTabClass}
              >
                <span>
                  运行<span className="lg:@max-[24rem]/console:sr-only">结果</span>
                </span>
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab
                ref={submissionTab}
                aria-label="提交结果"
                id="submission"
                onPress={expandConsole}
                className={consoleTabClass}
              >
                <span>
                  提交<span className="lg:@max-[24rem]/console:sr-only">结果</span>
                </span>
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
          {dock && (
            <div className="absolute top-1 right-1 flex items-center">
              {!collapsed && !dock.short && (
                <Tooltip delay={400} closeDelay={0}>
                  <Button
                    aria-label={dock.full ? '还原测试区' : '放大测试区'}
                    aria-controls={consoleBody}
                    onPress={dock.onMaximize}
                    variant="ghost"
                    isIconOnly
                    size="sm"
                  >
                    {dock.full ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
                  </Button>
                  <Tooltip.Content>{dock.full ? '还原测试区' : '放大测试区'}</Tooltip.Content>
                </Tooltip>
              )}
              <Tooltip delay={400} closeDelay={0}>
                <Button
                  ref={dock.toggle}
                  aria-expanded={!collapsed}
                  aria-controls={consoleBody}
                  onPress={dock.short && !collapsed ? dock.onReturnToCode : dock.onToggle}
                  aria-label={toggleLabel}
                  variant="ghost"
                  isIconOnly={collapsed || !dock.short}
                  size="sm"
                >
                  {collapsed ? (
                    <ChevronUp aria-hidden />
                  ) : dock.short ? (
                    <>
                      <ArrowLeft aria-hidden />
                      <span className="@max-[21rem]/console:hidden">返回代码</span>
                    </>
                  ) : (
                    <ChevronDown aria-hidden />
                  )}
                </Button>
                <Tooltip.Content>{toggleLabel}</Tooltip.Content>
              </Tooltip>
            </div>
          )}
          {(wide || !actionsTarget) && (
            <>
              {feedback}
              {runStatus}
            </>
          )}
          <div
            id={consoleBody}
            hidden={collapsed}
            inert={collapsed}
            className={collapsed ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}
          >
            <Tabs.Panel
              id="input"
              className={cn('min-h-0 min-w-0 text-sm', 'space-y-2.5 pt-3', body)}
            >
              <div className="flex min-w-0 items-center justify-between gap-1">
                <CaseStrip
                  label="选择测试用例"
                  items={[...samples, { key: CUSTOM, name: '自定义' }]}
                  selected={selectedCaseKey}
                  selectedRef={selectedCase}
                  onSelect={chooseCase}
                />
                {sample ? (
                  <Tooltip delay={400} closeDelay={0}>
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={disabled}
                      className="shrink-0 @max-[24rem]/console:w-8 @max-[24rem]/console:min-w-8 @max-[24rem]/console:px-0"
                      aria-label="复制到自定义"
                      onPress={() => writeCustom(sample.input)}
                    >
                      <CopyPlus aria-hidden className="@min-[24rem]/console:hidden" />
                      <span className="@max-[24rem]/console:hidden">复制到自定义</span>
                    </Button>
                    <Tooltip.Content>复制到自定义</Tooltip.Content>
                  </Tooltip>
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
                    aria-label="自定义输入数据"
                  />
                </section>
              )}
            </Tabs.Panel>
            <Tabs.Panel
              id="run"
              ref={reportPanel.ref}
              className={cn(
                '[container-type:size] min-h-0 min-w-0 text-sm',
                'space-y-3 pt-3',
                body,
              )}
            >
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
            <Tabs.Panel
              ref={submissionPanel.ref}
              id="submission"
              className={cn('min-h-0 min-w-0 text-sm', 'pt-3', body)}
            >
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
  const selectedButton = useCaseScroll(current?.key);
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
    <section aria-label="自定义运行结果" className="@container/report min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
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
        <span className="text-muted ml-auto min-w-0 text-xs wrap-anywhere tabular-nums">
          <span className="hidden @lg/report:inline">{attempt.scopeLabel} · </span>
          {attempt.languageName} · {attempt.started}
        </span>
        <Modal>
          <Button size="sm" variant="ghost" aria-label="查看运行代码">
            <FileCode2 aria-hidden="true" />
            <span className="hidden @md/report:inline">查看运行代码</span>
          </Button>
          <Modal.Backdrop>
            <Modal.Container>
              <Modal.Dialog className="sm:max-w-3xl">
                <Modal.CloseTrigger aria-label="关闭运行代码" />
                <Modal.Header>
                  <Modal.Heading>本次运行代码</Modal.Heading>
                  <span className="text-muted text-sm">
                    {attempt.scopeLabel} · {attempt.languageName} · {attempt.started} · 只读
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
        <Typography
          type="body-sm"
          role="alert"
          className="text-danger-soft-foreground wrap-anywhere"
        >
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
      ) : current ? (
        <CaseResult
          item={current}
          outcome={outcomes[current.key]}
          running={running?.key === current.key}
          onShowInput={() => onShowInput(current.key)}
        >
          {attempt.cases.length > 1 ? (
            <CaseStrip
              label="按用例查看结果"
              selected={current.key}
              selectedRef={selectedButton}
              onSelect={onSelect}
              items={attempt.cases.map((item) => {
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
                return {
                  key: item.key,
                  name: item.name,
                  status: verdict ? caseLabels[verdict] : isRunning ? '运行中' : '尚未运行',
                  icon: (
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
                  ),
                };
              })}
            />
          ) : null}
        </CaseResult>
      ) : null}
    </section>
  );
}

function CaseResult({
  item,
  outcome,
  running,
  onShowInput,
  children,
}: {
  item: RunCase;
  outcome: Outcome | undefined;
  running: boolean;
  onShowInput: () => void;
  children: ReactNode;
}) {
  const verdict = outcome?.verdict;
  const value = outcome?.value;
  const differenceId = useId();
  // 只标出公开样例的真实差异。自定义输入没有标准输出，截断或执行失败时也不推断差异。
  const difference = useMemo(
    () =>
      verdict === 'WA' && item.expected !== undefined
        ? firstTokenDifference(value?.stdout?.text ?? '', item.expected)
        : undefined,
    [item.expected, value, verdict],
  );
  const description = difference
    ? !difference.actual
      ? `缺少第 ${difference.ordinal} 项`
      : !difference.expected
        ? `多出第 ${difference.ordinal} 项`
        : `第 ${difference.ordinal} 项不同`
    : undefined;
  return (
    <section aria-label={`${item.name}结果`} className="min-w-0 space-y-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 empty:hidden">
        {children}
        {verdict && (children || failed(verdict)) ? (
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
        ) : null}
        {description ? (
          <span id={differenceId} className="text-danger-soft-foreground text-xs tabular-nums">
            {description}
          </span>
        ) : null}
      </div>
      {value ? (
        <>
          <div
            className="grid min-w-0 grid-cols-1 gap-2 @min-[26rem]/console:grid-cols-2"
            key={item.key}
          >
            <OutputView
              label="实际输出"
              text={value.stdout?.text ?? ''}
              truncated={value.stdout?.truncated}
              size="output"
              describedBy={difference ? differenceId : undefined}
              emphasis={
                difference?.actual && {
                  ...difference.actual,
                  className:
                    'bg-danger-soft text-danger-soft-foreground font-semibold underline decoration-2 underline-offset-2',
                }
              }
            />
            {item.expected !== undefined ? (
              <OutputView
                label="预期输出"
                text={item.expected}
                size="output"
                describedBy={difference ? differenceId : undefined}
                emphasis={
                  difference?.expected && {
                    ...difference.expected,
                    className:
                      'bg-success-soft text-success-soft-foreground font-semibold underline decoration-2 underline-offset-2',
                  }
                }
              />
            ) : (
              <OutputView label="输入" text={item.input} size="output" />
            )}
          </div>
          {value.stderr?.text || value.stderr?.truncated ? (
            <OutputView
              label="错误输出"
              text={value.stderr.text}
              truncated={value.stderr.truncated}
            />
          ) : null}
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <Typography type="body-xs" color="muted" className="min-w-0 tabular-nums">
              {value.cpuNs !== undefined && value.memoryBytes !== undefined ? (
                <span className="text-surface-foreground">
                  CPU {formatCpu(value.cpuNs)} · 内存 {formatMemory(value.memoryBytes)}{' '}
                </span>
              ) : null}
              （限制 {formatCpu(value.effectiveLimits.cpuNs)} ·{' '}
              {formatMemory(value.effectiveLimits.memoryBytes)}）
            </Typography>
            <Button variant="ghost" size="sm" onPress={onShowInput}>
              <ArrowLeft aria-hidden="true" />
              {item.key === CUSTOM ? '编辑自定义输入' : '查看测试用例'}
            </Button>
          </div>
          {item.expected !== undefined ? (
            <Disclosure>
              <Disclosure.Heading>
                <Button slot="trigger" variant="ghost" size="sm">
                  本次运行的输入
                  <Disclosure.Indicator />
                </Button>
              </Disclosure.Heading>
              <Disclosure.Content>
                <Disclosure.Body>
                  <OutputView label="输入" text={item.input} />
                </Disclosure.Body>
              </Disclosure.Content>
            </Disclosure>
          ) : null}
        </>
      ) : (
        <Typography type="body-sm" color="muted">
          {running ? '等待程序输出…' : `${item.name}尚未运行。`}
        </Typography>
      )}
    </section>
  );
}

function OutputView({
  label,
  editorLabel = label,
  text,
  truncated,
  size = 'auto',
  describedBy,
  emphasis,
}: {
  label: string;
  editorLabel?: string;
  text: string;
  truncated?: boolean | undefined;
  size?: 'auto' | 'output';
  describedBy?: string | undefined;
  emphasis?: TextEditorProps['emphasis'];
}) {
  const whitespaceOnly = text !== '' && !text.trim();
  return (
    <section
      aria-label={label}
      className="bg-surface-secondary text-surface-secondary-foreground min-w-0 overflow-hidden rounded-lg"
    >
      <div className="flex min-h-8 flex-wrap items-center gap-1 py-0.5 pr-1 pl-3 @xs/report:pl-4">
        <span className="min-w-0 text-xs font-medium wrap-anywhere">{label}</span>
        {truncated ? (
          <span className="text-warning-soft-foreground text-xs">已截断</span>
        ) : whitespaceOnly ? (
          <span className="text-muted text-xs">仅空白</span>
        ) : null}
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
          size={size}
          appearance="bare"
          aria-label={editorLabel}
          {...(describedBy ? { 'aria-describedby': describedBy } : {})}
          showWhitespace={whitespaceOnly}
          emphasis={emphasis}
        />
      ) : (
        <Typography type="body-xs" color="muted" className="px-3 pb-3 @xs/report:px-4">
          无{label}
        </Typography>
      )}
    </section>
  );
}
