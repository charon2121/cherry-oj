import { Button, buttonVariants, cn, Tabs, Tooltip, Typography } from '@heroui/react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import {
  ArrowLeft,
  BookOpen,
  Code2,
  Columns2,
  FileCode2,
  History,
  Maximize2,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import {
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import { EditorSplit, SplitLayout } from '@/components/editors/editor-split';
import { RequestState } from '@/components/request-state';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import {
  CustomRunWorkbench,
  type RunWorkbenchHandle,
} from '@/features/custom-runs/custom-run-workbench';
import { useRunInputs } from '@/features/custom-runs/use-run-inputs';
import { SubmissionHistoryPanel } from '@/features/submissions/submission-history-panel';
import { SubmissionPanel } from '@/features/submissions/submission-panel';
import { loadRecovery, recoveryKey } from '@/features/submissions/submission-recovery';
import type { AuthSessionData, ProblemDetail, PublicProblemLanguage } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

import { problemQuery, readyLanguagesQuery } from '../api/problems-api';
import { useTestPanel } from '../hooks/use-test-panel';
import { useWorkbenchMedia } from '../hooks/use-workbench-media';
import {
  defaultProblemCatalogSearch,
  problemCatalogRowAnchor,
} from '../lib/problem-catalog-search';
import { AnswerLanguagePicker } from './answer-language-picker';
import { ProblemCatalogSwitcher } from './problem-catalog-switcher';
import { ProblemHeaderTarget } from './problem-header-context';
import {
  DraftEditor,
  type DraftEditorHandle,
  Pane,
  PaneHeader,
  SourceEditor,
} from './problem-source-editor';
import { ProblemStatement } from './problem-statement';

const readingTabClass = 'w-auto flex-none gap-1.5 whitespace-nowrap [&_svg]:size-4';

export function ProblemDetailPage({ slug }: { slug: string }) {
  const problem = useQuery(problemQuery(slug));
  const { catalog, historySubmissionId, submissionId } = useSearch({
    from: '/_site/problems/$slug',
  });
  const returnSearch = catalog ?? defaultProblemCatalogSearch;
  if (!problem.data) {
    const notFound =
      problem.error instanceof ApiError && problem.error.code === 'PROBLEM_NOT_FOUND';
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-2xl py-8">
          <RequestState
            {...(problem.isPending
              ? { variant: 'loading' as const, progressLabel: '正在加载题目…' }
              : { variant: notFound ? ('empty' as const) : ('error' as const) })}
            size="page"
            title={
              problem.isPending
                ? '正在加载题目…'
                : notFound
                  ? '题目不存在或尚未公开'
                  : '题目暂时无法加载'
            }
            action={
              problem.isPending ? undefined : (
                <div className="flex flex-wrap items-center gap-2">
                  {notFound && (historySubmissionId || submissionId) && (
                    <Link
                      to="/submissions"
                      search={{ historySubmissionId: historySubmissionId ?? submissionId }}
                      className={buttonVariants({ variant: 'primary' })}
                    >
                      查看本人提交
                    </Link>
                  )}
                  <Link
                    to="/problems"
                    search={returnSearch}
                    className={buttonVariants({ variant: 'outline' })}
                  >
                    返回题库
                  </Link>
                </div>
              )
            }
          >
            {problem.isPending || notFound ? null : (
              <Button variant="outline" onPress={() => void problem.refetch()} size="md">
                重试
              </Button>
            )}
          </RequestState>
        </div>
      </div>
    );
  }
  return (
    <ProblemWorkbench
      key={problem.data.problemId}
      data={problem.data}
      unavailable={problem.isError}
    />
  );
}

function ProblemWorkbench({ data, unavailable }: { data: ProblemDetail; unavailable: boolean }) {
  const historySearch = useSearch({ from: '/_site/problems/$slug' });
  const navigate = useNavigate({ from: '/problems/$slug' });
  const router = useRouter();
  // 题目没有版本：管理员改了题面，刷新后即可看到新题面；本机草稿按题目保存，不受影响。
  const [pane, setPane] = useState<'statement' | 'code' | 'tests'>(() => {
    if (historySearch.tab === 'submissions' && historySearch.historyOrigin !== 'result')
      return 'statement';
    if (historySearch.submissionId) return 'tests';
    return historySearch.answerLanguage ? 'code' : 'statement';
  });
  const [actionsTarget, setActionsTarget] = useState<HTMLDivElement | null>(null);
  const paneId = useId();
  const [focusEditing, setFocusEditing] = useState(false);
  const [selectedLanguageId, setSelectedLanguageId] = useState<string>();
  const [previewStarter, setPreviewStarter] = useState(false);
  const wide = useWorkbenchMedia('(min-width: 1024px)');
  const codePane = useRef<HTMLDivElement>(null);
  const draftEditor = useRef<DraftEditorHandle>(null);
  const resultEntry = useRef<string | undefined>(undefined);
  const historyTab = useRef<HTMLDivElement>(null);
  const tests = useRef<RunWorkbenchHandle>(null);
  const headerTarget = useContext(ProblemHeaderTarget);
  const identity = useQuery({ ...sessionQueryOptions(), refetchInterval: 15_000 });
  const guest = identity.isSuccess && !identity.data.authenticated;
  const activeAccount =
    !identity.isError &&
    identity.data?.authenticated &&
    identity.data.user.status === 'ACTIVE' &&
    !identity.data.user.passwordChangeRequired;
  function chooseSample(ordinal: number) {
    if (!tests.current) return;
    tests.current.selectSample(ordinal);
  }
  const languages = useQuery(readyLanguagesQuery(data.slug));
  const readyLanguages = languages.isError ? undefined : languages.data;
  // 首次打开才允许回退。轮询发现当前语言下线时暂停草稿，切换必须经过保存检查。
  const preferred = selectedLanguageId ?? historySearch.answerLanguage;
  const language =
    readyLanguages?.find((item) => item.id === preferred) ??
    (!selectedLanguageId || guest ? readyLanguages?.[0] : undefined);
  const paused = data.allowedLanguages.find((item) => item.id === selectedLanguageId);
  if (!selectedLanguageId && language) setSelectedLanguageId(language.id);
  const selectLanguage = (languageId: string) => {
    const next = readyLanguages?.find((item) => item.id === languageId);
    if (!next) return;
    setSelectedLanguageId(next.id);
    if (!next.starterCode.trim()) setPreviewStarter(false);
    if (historySearch.answerLanguage) {
      void navigate({
        search: (previous) => ({ ...previous, answerLanguage: next.id }),
        replace: true,
      });
    }
  };
  const requestLanguage = (languageId: string) => {
    if (languageId === language?.id) return;
    if (draftEditor.current) draftEditor.current.requestLanguageChange(languageId);
    else selectLanguage(languageId);
  };

  const breadcrumb = (
    <nav
      aria-label="面包屑"
      className="flex min-h-7 min-w-0 flex-1 items-center gap-1 text-sm lg:max-w-[calc(50vw-14rem)]"
    >
      <Link
        to="/problems"
        search={historySearch.catalog ?? defaultProblemCatalogSearch}
        hash={problemCatalogRowAnchor(data.slug)}
        className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'shrink-0' })}
      >
        <ArrowLeft className="hidden sm:block" aria-hidden="true" />
        题库
      </Link>
      <span className="bg-separator h-4 w-px shrink-0" aria-hidden />
      <ProblemCatalogSwitcher
        catalog={historySearch.catalog ?? defaultProblemCatalogSearch}
        slug={data.slug}
        title={data.title}
        recent={!historySearch.catalog}
      />
    </nav>
  );
  const viewingHistory = historySearch.tab === 'submissions';
  // 没有可用语言时保留用户上次的编辑位置，只临时切换到阅读区。
  const visiblePane = !language || (!wide && viewingHistory) ? 'statement' : pane;
  const hasStarter = guest && !viewingHistory && !unavailable && !!language?.starterCode.trim();
  function selectReadingTab(value: string) {
    setPreviewStarter(value === 'starter');
    if (value === 'submissions') setFocusEditing(false);
    if ((value === 'submissions') === viewingHistory) return;
    void navigate({
      search: (previous) => ({
        ...previous,
        ...(previous.historyOrigin === 'result'
          ? { historyOrigin: undefined, historySubmissionId: undefined }
          : {}),
        tab: value === 'submissions' ? 'submissions' : 'statement',
      }),
      replace: value !== 'submissions',
      resetScroll: false,
    });
  }
  function showAnswer(target: 'code' | 'tests') {
    setPane(target);
    // 窄屏离开历史后取消直达历史的路由标记，保留筛选与记录 ID 供返回时使用。
    // 否则后续提交链接刷新时会优先打开旧记录。
    if (!wide && viewingHistory) selectReadingTab('statement');
  }
  const availability =
    !language && !unavailable && !viewingHistory ? (
      <div className="border-separator bg-surface-secondary text-surface-secondary-foreground @container flex shrink-0 flex-wrap items-center gap-1 border-t px-3 py-2 sm:gap-2 sm:px-6">
        <Typography type="body-sm" role="status" className="grow basis-24 text-balance">
          {languages.isPending
            ? '正在检查可用语言…'
            : languages.isError
              ? '无法获取可用语言'
              : paused && readyLanguages?.length
                ? paused.displayName + ' 暂不可用，草稿已保留'
                : '暂时无法作答，正在自动检查'}
        </Typography>
        {!languages.isPending && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1 sm:gap-2">
            {activeAccount && !!readyLanguages?.length && (
              <AnswerLanguagePicker
                languages={readyLanguages}
                value={null}
                label="切换作答语言"
                onChange={requestLanguage}
              />
            )}
            {activeAccount && historySearch.submissionId && (
              <Link
                to="/problems/$slug"
                params={{ slug: data.slug }}
                search={{
                  ...historySearch,
                  tab: 'submissions',
                  historyOrigin: undefined,
                  historySubmissionId: historySearch.submissionId,
                }}
                className={buttonVariants({
                  variant: 'outline',
                  size: 'sm',
                  className: '@max-[11rem]:px-1',
                })}
                onClick={() => setFocusEditing(false)}
              >
                查看本次提交
              </Link>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="@max-[13rem]:min-w-8 @max-[13rem]:px-1"
              isPending={languages.isFetching}
              aria-label={languages.isError ? '重试可用语言' : '刷新可用语言'}
              onPress={() => void languages.refetch()}
            >
              <RefreshCw
                aria-hidden
                className={cn(languages.isFetching && 'motion-safe:animate-spin')}
              />
              <span className="@max-[13rem]:hidden">{languages.isError ? '重试' : '刷新'}</span>
            </Button>
          </div>
        )}
      </div>
    ) : null;
  const statement = (
    <Tabs
      variant="secondary"
      selectedKey={
        viewingHistory ? 'submissions' : hasStarter && previewStarter ? 'starter' : 'statement'
      }
      onSelectionChange={(value) => selectReadingTab(String(value))}
      className="min-h-0 min-w-0 flex-1 gap-0"
    >
      <Tabs.ListContainer
        className={cn(
          'border-separator shrink-0 border-b px-3 pt-3 sm:px-4',
          (guest ? !hasStarter && !viewingHistory : !wide) && 'hidden',
        )}
      >
        <Tabs.List aria-label="题目内容" className="flex-nowrap justify-start">
          <Tabs.Tab id="statement" className={readingTabClass}>
            <BookOpen aria-hidden="true" />
            题目描述
            <Tabs.Indicator />
          </Tabs.Tab>
          {hasStarter ? (
            <Tabs.Tab id="starter" className={readingTabClass}>
              <FileCode2 aria-hidden="true" />
              起始代码
              <Tabs.Indicator />
            </Tabs.Tab>
          ) : null}
          {!guest || viewingHistory ? (
            <Tabs.Tab
              ref={wide || guest ? historyTab : undefined}
              id="submissions"
              className={readingTabClass}
            >
              <History aria-hidden="true" />
              提交记录
              <Tabs.Indicator />
            </Tabs.Tab>
          ) : null}
        </Tabs.List>
      </Tabs.ListContainer>
      <Tabs.Panel
        shouldForceMount
        id="statement"
        className="bg-surface text-surface-foreground min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-0 text-sm data-inert:hidden"
      >
        {unavailable ? (
          <Typography type="body-sm" color="muted" role="alert" className="p-4">
            题目状态暂时无法确认，请刷新页面。历史代码仍可复制。
          </Typography>
        ) : (
          <ProblemStatement
            data={data}
            languages={data.allowedLanguages}
            onChooseSample={activeAccount && language ? chooseSample : undefined}
          />
        )}
      </Tabs.Panel>
      {hasStarter && language ? (
        <Tabs.Panel
          id="starter"
          className="flex min-h-0 min-w-0 flex-1 flex-col p-0 data-exiting:hidden"
        >
          <div className="text-muted flex shrink-0 items-center gap-2 border-b px-4 py-2 text-sm">
            <FileCode2 aria-hidden="true" className="size-4" />
            {language.displayName} · 只读
          </div>
          <SourceEditor
            key={language.id}
            value={language.starterCode}
            onChange={() => undefined}
            languageId={language.id}
            languageName={language.displayName}
            readOnly
          />
        </Tabs.Panel>
      ) : null}
      {!guest || viewingHistory ? (
        <Tabs.Panel id="submissions" className="min-h-0 min-w-0 flex-1 overflow-hidden p-0 text-sm">
          <div className="flex h-full min-h-0 min-w-0 flex-col">
            <SubmissionHistoryPanel
              problem={data}
              canLoad={!unavailable && readyLanguages !== undefined}
              readyLanguages={readyLanguages ?? []}
              activeLanguageId={language?.id}
              onSelectLanguage={requestLanguage}
              onCompare={(value) => {
                if (!unavailable) draftEditor.current?.requestCompare(value);
              }}
              onAccessLost={() => draftEditor.current?.dismissHistory()}
              onReturnResult={() => {
                tests.current?.showSubmission();
                setPane('tests');
                if (
                  resultEntry.current &&
                  resultEntry.current === router.state.location.state.__TSR_key &&
                  router.history.canGoBack()
                )
                  router.history.back();
                else
                  void navigate({
                    search: (previous) => ({
                      ...previous,
                      tab: 'statement',
                      historyOrigin: undefined,
                      historySubmissionId: undefined,
                    }),
                    replace: true,
                    resetScroll: false,
                  });
              }}
              onLoad={(value) => {
                if (!unavailable) draftEditor.current?.requestLoad(value);
              }}
            />
          </div>
        </Tabs.Panel>
      ) : null}
    </Tabs>
  );
  if (guest) {
    const guestHeader = headerTarget ? createPortal(breadcrumb, headerTarget) : null;
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col">
        <h1 className="sr-only">{data.title}</h1>
        {guestHeader}
        <div className="flex min-h-0 flex-1 sm:px-4 sm:pb-3">
          <Pane label="题目" className="mx-auto max-w-5xl">
            {statement}
            {availability}
            {!viewingHistory && !unavailable && language ? (
              <div className="flex min-w-0 shrink-0 items-center gap-2 border-t px-3 py-2 sm:px-6 sm:py-3">
                <AnswerLanguagePicker
                  languages={readyLanguages ?? []}
                  value={language.id}
                  onChange={selectLanguage}
                />
                <Link
                  to="/login"
                  search={{
                    returnTo: router.buildLocation({
                      to: '/problems/$slug',
                      params: { slug: data.slug },
                      search: { ...historySearch, answerLanguage: language.id },
                    }).href,
                  }}
                  className={buttonVariants({ className: 'ml-auto shrink-0' })}
                >
                  <Code2 aria-hidden="true" />
                  登录后编写代码
                </Link>
              </div>
            ) : null}
          </Pane>
        </div>
      </div>
    );
  }
  const canTest = Boolean(activeAccount && language);
  const code = (
    <ProblemCode
      key={identity.data?.authenticated ? identity.data.user.id : 'anonymous'}
      data={data}
      shortcutScope={codePane}
      draftRef={draftEditor}
      testsRef={tests}
      session={identity}
      unavailable={unavailable}
      wide={wide}
      historyVisible={wide && !focusEditing && viewingHistory}
      editorViewControl={
        wide && (
          <Tooltip delay={400}>
            <Button
              variant="ghost"
              size="sm"
              isIconOnly
              aria-label={focusEditing ? '显示题面' : '专注编辑'}
              onPress={() => {
                if (!focusEditing) setPane('code');
                setFocusEditing((focused) => !focused);
              }}
            >
              {focusEditing ? <Columns2 aria-hidden /> : <Maximize2 aria-hidden />}
            </Button>
            <Tooltip.Content>{focusEditing ? '显示题面' : '专注编辑'}</Tooltip.Content>
          </Tooltip>
        )
      }
      language={language}
      languages={readyLanguages ?? []}
      onRequestLanguage={requestLanguage}
      onSelectLanguage={selectLanguage}
      actionsTarget={language ? actionsTarget : null}
      testsVisible={visiblePane === 'tests' && canTest}
      onShowTests={() => showAnswer('tests')}
      onShowCode={() => showAnswer('code')}
      onOpenHistory={(id) => {
        setFocusEditing(false);
        setPane('tests');
        void navigate({
          search: (previous) => ({
            ...previous,
            tab: 'submissions',
            historySubmissionId: id,
            historyOrigin: 'result',
          }),
          resetScroll: false,
        }).then(() => {
          resultEntry.current = router.state.location.state.__TSR_key;
          historyTab.current?.focus();
        });
      }}
    />
  );

  const layout = !language
    ? 'first'
    : wide
      ? focusEditing
        ? 'second'
        : 'split'
      : visiblePane === 'statement'
        ? 'first'
        : 'second';
  const showStatement = layout !== 'second';
  const showCode = layout !== 'first';
  const mobileTab =
    visiblePane === 'statement'
      ? viewingHistory
        ? 'submissions'
        : 'statement'
      : visiblePane === 'tests' && !canTest
        ? 'code'
        : visiblePane;
  const header = (
    <div className="flex min-w-0 items-center">
      {breadcrumb}
      {wide && <div ref={setActionsTarget} className="absolute left-1/2 -translate-x-1/2" />}
    </div>
  );

  // 保留两侧的编辑会话与滚动位置。手机把历史移到主切换栏，免去题目内的第二层导航。
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <h1 className="sr-only">{data.title}</h1>
      {headerTarget ? createPortal(header, headerTarget) : null}
      {!wide && (
        <Tabs
          variant="secondary"
          selectedKey={mobileTab}
          onSelectionChange={(value) => {
            if (value === 'code' || value === 'tests') {
              showAnswer(value);
              return;
            }
            if (value === 'statement') setPane('statement');
            selectReadingTab(value === 'submissions' ? 'submissions' : 'statement');
          }}
          className="bg-surface border-separator shrink-0 border-b"
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="答题区域" className="w-full flex-nowrap justify-evenly">
              {(
                [
                  ['statement', '题目', BookOpen],
                  ['code', '代码', Code2],
                  ['tests', '测试', Terminal],
                  ['submissions', '提交记录', History],
                ] as const
              ).map(([key, label, Icon]) =>
                (key === 'code' && !language) || (key === 'tests' && !canTest) ? null : (
                  <Tabs.Tab
                    key={key}
                    id={key}
                    ref={key === 'submissions' ? historyTab : undefined}
                    render={(props) =>
                      'href' in props ? (
                        <a {...props}>{props.children}</a>
                      ) : (
                        <div
                          {...props}
                          aria-controls={
                            paneId +
                            (key === 'statement' || key === 'submissions' ? '-reading' : '-answer')
                          }
                        />
                      )
                    }
                    className="flex-1 gap-1 px-1 whitespace-nowrap"
                  >
                    <Icon className="size-4 max-[380px]:hidden" aria-hidden />
                    {label}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                ),
              )}
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      )}
      <div className="min-h-0 flex-1 lg:px-2 lg:pb-2">
        <EditorSplit
          orientation="horizontal"
          layout={layout}
          label="调整题目与代码的宽度"
          storageKey="cherry-oj.problem-split.columns"
          defaultRatio={0.48}
          className={cn('h-full', !language && 'mx-auto max-w-5xl')}
          first={
            <div
              id={paneId + '-reading'}
              aria-label={wide ? undefined : viewingHistory ? '提交记录' : '题目'}
              hidden={!showStatement}
              inert={!showStatement}
              role={wide ? 'presentation' : 'tabpanel'}
              tabIndex={wide ? -1 : 0}
              onFocusCapture={() => {
                if (wide) setPane('statement');
              }}
              className="flex min-h-0 min-w-0 flex-1 flex-col text-sm"
            >
              <Pane label="题目">
                {statement}
                {availability}
              </Pane>
            </div>
          }
          second={
            <div
              id={paneId + '-answer'}
              ref={codePane}
              aria-label={wide ? undefined : mobileTab === 'tests' ? '测试' : '代码'}
              hidden={!showCode}
              inert={!showCode}
              role={wide ? 'presentation' : 'tabpanel'}
              tabIndex={wide ? -1 : 0}
              onFocusCapture={(event) => {
                if (wide) setPane(event.target.closest('[data-console]') ? 'tests' : 'code');
              }}
              className="flex min-h-0 min-w-0 flex-1 flex-col text-sm"
            >
              {code}
              {!wide && (
                <div
                  ref={setActionsTarget}
                  className="bg-surface border-separator shrink-0 border-t px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] empty:hidden"
                />
              )}
            </div>
          }
        />
      </div>
    </div>
  );
}

function ProblemCode({
  data,
  shortcutScope,
  draftRef,
  testsRef,
  session,
  unavailable,
  wide,
  historyVisible,
  editorViewControl,
  language: readyLanguage,
  languages,
  onRequestLanguage,
  onSelectLanguage,
  onShowCode,
  actionsTarget,
  testsVisible,
  onShowTests,
  onOpenHistory,
}: {
  data: ProblemDetail;
  shortcutScope: RefObject<HTMLElement | null>;
  draftRef: RefObject<DraftEditorHandle | null>;
  testsRef: Ref<RunWorkbenchHandle>;
  session: UseQueryResult<AuthSessionData>;
  unavailable: boolean;
  wide: boolean;
  historyVisible: boolean;
  editorViewControl: ReactNode;
  language: PublicProblemLanguage | undefined;
  languages: PublicProblemLanguage[];
  onRequestLanguage: (languageId: string) => void;
  onSelectLanguage: (languageId: string) => void;
  onShowCode: () => void;
  actionsTarget: HTMLDivElement | null;
  testsVisible: boolean;
  onShowTests: () => void;
  onOpenHistory: (id: string) => void;
}) {
  const panel = useTestPanel(wide, testsVisible);
  const inputs = useRunInputs(data);
  const { submissionId } = useSearch({ from: '/_site/problems/$slug' });
  const returnTo = useLocation({ select: (location) => location.href });
  // 同一账号和题目内暂停编辑器，保留内存中的草稿、撤销栈和自测输入。
  // 暂停期间不允许执行、提交或载入历史代码，面板和工具栏都不可交互。
  const [lastLanguage, setLastLanguage] = useState(readyLanguage);
  if (readyLanguage && readyLanguage !== lastLanguage) setLastLanguage(readyLanguage);
  const language = readyLanguage ?? lastLanguage;
  if (!language) return null;
  const user = session.data?.authenticated ? session.data.user : undefined;
  const editableIdentity = user && user.status === 'ACTIVE' && !user.passwordChangeRequired;
  const notice = session.isPending
    ? '正在确认登录状态…'
    : session.isError
      ? '登录状态暂时无法确认，代码已暂停编辑。请重试。'
      : user?.passwordChangeRequired
        ? '请修改密码后继续编写代码。'
        : user?.status === 'DISABLED'
          ? '当前账号不可用，代码为只读预览。'
          : null;
  const header = readyLanguage ? (
    <AnswerLanguagePicker languages={languages} value={language.id} onChange={onRequestLanguage} />
  ) : null;
  const noticeBar = notice ? (
    <div
      className="text-default-foreground flex shrink-0 flex-wrap items-center gap-2 px-4 py-2 text-xs"
      role="status"
    >
      {notice ? <span>{notice}</span> : null}
      {session.isError ? (
        <Button variant="outline" onPress={() => void session.refetch()}>
          重试登录状态
        </Button>
      ) : user?.passwordChangeRequired ? (
        <Link
          to="/account/password"
          search={{ returnTo }}
          className={buttonVariants({ size: 'md' })}
        >
          修改密码后继续
        </Link>
      ) : null}
    </div>
  ) : null;

  if (!editableIdentity) {
    return (
      <Pane label="代码">
        <PaneHeader start={header} />
        {noticeBar}
        {!session.isPending && language.starterCode ? (
          <SourceEditor
            value={language.starterCode}
            onChange={() => undefined}
            languageId={language.id}
            languageName={language.displayName}
            readOnly
          />
        ) : null}
      </Pane>
    );
  }

  function returnToCode() {
    panel.showCode();
    onShowCode();
    requestAnimationFrame(() => draftRef.current?.focusCode());
  }
  const submissionProblem = { ...data, allowedLanguages: [language] };
  const disabled = session.isError || unavailable || !readyLanguage;

  return (
    <DraftEditor
      key={`${user.id}:${data.problemId}:${language.id}`}
      userId={user.id}
      problemId={data.problemId}
      languageId={language.id}
      languageName={language.displayName}
      codeMode={data.codeMode}
      starterCode={language.starterCode}
      readOnly={disabled}
      ref={draftRef}
      canSwitchLanguage={!session.isError && !unavailable && languages.length > 0}
      onSelectLanguage={onSelectLanguage}
      onShowCode={() => {
        panel.showCode();
        onShowCode();
      }}
      toolbarStart={header}
      toolbarEnd={editorViewControl}
      renderSubmission={(source) => (
        <CustomRunWorkbench
          ref={testsRef}
          inputs={inputs}
          shortcutScope={shortcutScope}
          userId={user.id}
          problem={submissionProblem}
          source={source}
          disabled={disabled}
          wide={wide}
          actionsTarget={actionsTarget}
          onReveal={onShowTests}
          onResultView={panel.setResult}
          {...(wide
            ? {
                dock: {
                  ...panel.dock,
                  onReturnToCode: returnToCode,
                },
              }
            : {})}
          showSubmissionFirst={() => {
            try {
              return Boolean(
                submissionId || loadRecovery(recoveryKey(user.id, data.problemId, language.id)),
              );
            } catch {
              // 读取错误在提交按钮旁显示，仍可继续运行测试用例。
              return false;
            }
          }}
          renderSubmission={(controls) => (
            <SubmissionPanel
              shortcutScope={shortcutScope}
              historyVisible={historyVisible}
              {...controls}
              userId={user.id}
              problem={submissionProblem}
              resultLanguages={data.allowedLanguages}
              source={source}
              disabled={disabled}
              onOpenHistory={onOpenHistory}
            />
          )}
        />
      )}
      layout={(editor: ReactNode, submission: ReactNode) => (
        <SplitLayout
          {...panel.split}
          orientation="vertical"
          label="调整代码与测试区的高度"
          className={cn('flex-1', wide && panel.dock.collapsed && 'gap-2')}
          first={
            <Pane label="代码" onFocus={panel.onEditorFocus}>
              {noticeBar}
              {editor}
            </Pane>
          }
          second={
            <Pane label="测试">
              <div
                data-console
                onKeyDownCapture={(event) => {
                  if (
                    wide &&
                    panel.dock.full &&
                    event.key === 'Escape' &&
                    !event.defaultPrevented &&
                    !event.nativeEvent.isComposing &&
                    event.currentTarget.contains(event.target as Node)
                  ) {
                    event.preventDefault();
                    returnToCode();
                  }
                }}
                className="flex min-h-0 min-w-0 flex-1 flex-col"
              >
                {submission}
              </div>
            </Pane>
          }
        />
      )}
    />
  );
}
