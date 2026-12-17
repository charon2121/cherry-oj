import { Button, buttonVariants, cn, Tabs, Typography } from '@heroui/react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Code2,
  Columns2,
  FileCode2,
  History,
  Maximize2,
} from 'lucide-react';
import { type ReactNode, type Ref, useContext, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { EditorSplit } from '@/components/editors/editor-split';
import { RequestState } from '@/components/request-state';
import { SelectField } from '@/components/select-field';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import {
  CustomRunWorkbench,
  type RunWorkbenchHandle,
} from '@/features/custom-runs/custom-run-workbench';
import { sourceFileName } from '@/features/languages/language';
import { SubmissionHistoryPanel } from '@/features/submissions/submission-history-panel';
import { SubmissionPanel } from '@/features/submissions/submission-panel';
import { loadRecovery, recoveryKey } from '@/features/submissions/submission-recovery';
import type { AuthSessionData, ProblemDetail, PublicProblemLanguage } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

import { problemQuery, readyLanguagesQuery } from '../api/problems-api';
import { useWorkbenchMedia } from '../hooks/use-workbench-media';
import {
  defaultProblemCatalogSearch,
  problemCatalogRowAnchor,
} from '../lib/problem-catalog-search';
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
  const { catalog } = useSearch({ from: '/_site/problems/$slug' });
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
                <Link
                  to="/problems"
                  search={returnSearch}
                  className={buttonVariants({ variant: 'outline' })}
                >
                  返回题库
                </Link>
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
  const [pane, setPane] = useState<'statement' | 'code'>(() =>
    historySearch.answerLanguage && historySearch.tab !== 'submissions' ? 'code' : 'statement',
  );
  const paneId = useId();
  const [focusEditing, setFocusEditing] = useState(false);
  const [selectedLanguageId, setSelectedLanguageId] = useState(historySearch.answerLanguage);
  const [previewStarter, setPreviewStarter] = useState(false);
  const wide = useWorkbenchMedia('(min-width: 1024px)');
  const draftEditor = useRef<DraftEditorHandle>(null);
  const historyTab = useRef<HTMLDivElement>(null);
  const tests = useRef<RunWorkbenchHandle>(null);
  const headerTarget = useContext(ProblemHeaderTarget);
  const identity = useQuery({ ...sessionQueryOptions(), refetchInterval: 15_000 });
  const guest = identity.isSuccess && !identity.data.authenticated;
  const canChooseSample =
    !identity.isError &&
    identity.data?.authenticated &&
    identity.data.user.status === 'ACTIVE' &&
    !identity.data.user.passwordChangeRequired;
  function chooseSample(ordinal: number) {
    if (!tests.current) return;
    setPane('code');
    draftEditor.current?.showTests();
    tests.current.selectSample(ordinal);
  }
  const languages = useQuery(readyLanguagesQuery(data.slug));
  const readyLanguages = languages.isError ? undefined : languages.data;
  const language =
    readyLanguages?.find((item) => item.id === selectedLanguageId) ?? readyLanguages?.[0];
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
    <nav aria-label="面包屑" className="flex min-h-7 min-w-0 items-center gap-1.5 text-sm">
      <Link
        to="/problems"
        search={historySearch.catalog ?? defaultProblemCatalogSearch}
        hash={problemCatalogRowAnchor(data.slug)}
        className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'shrink-0' })}
      >
        <ArrowLeft className="hidden min-[380px]:block" aria-hidden="true" />
        题库
      </Link>
      <ChevronRight className="text-muted size-3.5 shrink-0" aria-hidden="true" />
      <ProblemCatalogSwitcher
        catalog={historySearch.catalog ?? defaultProblemCatalogSearch}
        slug={data.slug}
        title={data.title}
        recent={!historySearch.catalog}
      />
    </nav>
  );
  const viewingHistory = historySearch.tab === 'submissions';
  const hasStarter = guest && !viewingHistory && !unavailable && !!language?.starterCode.trim();
  const statement = (
    <Tabs
      variant="secondary"
      selectedKey={
        viewingHistory ? 'submissions' : hasStarter && previewStarter ? 'starter' : 'statement'
      }
      onSelectionChange={(value) => {
        setPreviewStarter(value === 'starter');
        if (value !== 'submissions' && !viewingHistory) return;
        void navigate({
          search: (previous) => ({
            ...previous,
            tab: value === 'submissions' ? 'submissions' : 'statement',
          }),
          replace: true,
        });
      }}
      className="min-h-0 min-w-0 flex-1 gap-0"
    >
      <Tabs.ListContainer className="bg-surface-secondary min-h-12 shrink-0 px-3 pt-2 sm:px-4">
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
            <Tabs.Tab ref={historyTab} id="submissions" className={readingTabClass}>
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
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-0 text-sm data-inert:hidden"
      >
        {unavailable ? (
          <Typography type="body-sm" color="muted" role="alert" className="p-4">
            题目状态暂时无法确认，请刷新页面。历史代码仍可复制。
          </Typography>
        ) : (
          <ProblemStatement
            data={data}
            languages={data.allowedLanguages}
            {...(guest ? { className: 'max-w-3xl' } : {})}
            onChooseSample={canChooseSample && language ? chooseSample : undefined}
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
            {sourceFileName(language.id, data.codeMode)} · 只读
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
        <Tabs.Panel
          id="submissions"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-0 text-sm"
        >
          <SubmissionHistoryPanel
            problem={data}
            canLoad={!unavailable && readyLanguages !== undefined}
            readyLanguages={readyLanguages ?? []}
            activeLanguageId={language?.id}
            onSelectLanguage={requestLanguage}
            onLoad={(value) => {
              if (!unavailable) draftEditor.current?.requestLoad(value);
            }}
          />
        </Tabs.Panel>
      ) : null}
    </Tabs>
  );
  if (guest) {
    const guestHeader =
      wide && headerTarget ? (
        createPortal(breadcrumb, headerTarget)
      ) : (
        <div className="shrink-0 border-b px-3 py-1.5 sm:px-4">{breadcrumb}</div>
      );
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col">
        <h1 className="sr-only">{data.title}</h1>
        {guestHeader}
        <div className="bg-surface-secondary flex min-h-0 flex-1">
          <Pane label="题目" className="bg-surface mx-auto max-w-3xl sm:border-x">
            {statement}
            {!viewingHistory && !unavailable ? (
              <div className="flex min-w-0 shrink-0 items-center gap-2 border-t px-3 py-2 sm:px-6 sm:py-3">
                {language ? (
                  <>
                    <SelectField
                      label="作答语言"
                      labelPlacement="hidden"
                      items={(readyLanguages ?? []).map((item) => ({
                        value: item.id,
                        label: item.displayName,
                      }))}
                      value={language.id}
                      onValueChange={selectLanguage}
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
                  </>
                ) : languages.isError ? (
                  <Button variant="outline" onPress={() => void languages.refetch()}>
                    重试可用语言
                  </Button>
                ) : (
                  <Typography type="body-sm" color="muted" role="status" className="py-2">
                    {languages.isPending ? '正在检查可用语言…' : '此题目暂时没有就绪的作答语言。'}
                  </Typography>
                )}
              </div>
            ) : null}
          </Pane>
        </div>
      </div>
    );
  }
  const code = (
    <ProblemCode
      key={data.problemId}
      data={data}
      draftRef={draftEditor}
      testsRef={tests}
      session={identity}
      unavailable={unavailable}
      wide={wide}
      language={language}
      languages={languages}
      onRequestLanguage={requestLanguage}
      onSelectLanguage={selectLanguage}
      onShowCode={() => setPane('code')}
      onOpenHistory={(id) => {
        setFocusEditing(false);
        setPane('statement');
        void navigate({
          search: (previous) => ({ ...previous, tab: 'submissions', historySubmissionId: id }),
          replace: true,
        }).then(() => historyTab.current?.focus());
      }}
    />
  );

  const layout = wide
    ? focusEditing
      ? 'second'
      : 'split'
    : pane === 'statement'
      ? 'first'
      : 'second';
  const showStatement = layout !== 'second';
  const showCode = layout !== 'first';
  const header = (
    <div className="flex min-w-0 items-center justify-between gap-2">
      {breadcrumb}
      {wide ? (
        <Button
          type="button"
          variant="outline"
          className="shrink-0"
          onPress={() => setFocusEditing((focused) => !focused)}
        >
          {focusEditing ? <Columns2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          {focusEditing ? '显示题面' : '专注编辑'}
        </Button>
      ) : (
        <Tabs
          variant="secondary"
          selectedKey={pane}
          onSelectionChange={(value) => setPane(value === 'code' ? 'code' : 'statement')}
          className="shrink-0"
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="答题区域" className="w-fit shrink-0 flex-nowrap gap-0 p-0">
              <Tabs.Tab
                id="statement"
                render={(props) =>
                  'href' in props ? (
                    <a {...props}>{props.children}</a>
                  ) : (
                    <div {...props} aria-controls={paneId + '-statement'} />
                  )
                }
                className={readingTabClass}
              >
                <BookOpen className="hidden min-[380px]:block" aria-hidden="true" />
                题目
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab
                id="code"
                render={(props) =>
                  'href' in props ? (
                    <a {...props}>{props.children}</a>
                  ) : (
                    <div {...props} aria-controls={paneId + '-code'} />
                  )
                }
                className={readingTabClass}
              >
                <Code2 className="hidden min-[380px]:block" aria-hidden="true" />
                代码
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      )}
    </div>
  );

  // 视口和专注模式只调整容器。编辑器、测试会话及题面滚动区保持挂载。
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="bg-surface-secondary flex min-h-0 flex-1 flex-col">
        <h1 className="sr-only">{data.title}</h1>
        {wide && headerTarget ? (
          createPortal(header, headerTarget)
        ) : (
          <div className="bg-background shrink-0 border-b px-3 py-1.5 sm:px-4">{header}</div>
        )}
        <div className="min-h-0 flex-1">
          <div className="bg-background h-full min-h-0 min-w-0">
            <EditorSplit
              orientation="horizontal"
              layout={layout}
              label="调整题目与代码的宽度"
              storageKey="cherry-oj.problem-split.columns"
              defaultRatio={0.39}
              className="h-full"
              first={
                <div
                  id={paneId + '-statement'}
                  aria-label={wide ? undefined : '题目'}
                  hidden={!showStatement}
                  inert={!showStatement}
                  role={wide ? 'presentation' : 'tabpanel'}
                  tabIndex={wide ? -1 : 0}
                  onFocusCapture={() => {
                    if (wide) setPane('statement');
                  }}
                  className="flex min-h-0 min-w-0 flex-1 flex-col text-sm"
                >
                  <Pane label="题目">{statement}</Pane>
                </div>
              }
              second={
                <div
                  id={paneId + '-code'}
                  aria-label={wide ? undefined : '代码'}
                  hidden={!showCode}
                  inert={!showCode}
                  role={wide ? 'presentation' : 'tabpanel'}
                  tabIndex={wide ? -1 : 0}
                  onFocusCapture={() => {
                    if (wide) setPane('code');
                  }}
                  className={cn(
                    'min-h-0 min-w-0 text-sm',
                    'flex flex-1 flex-col',
                    !wide && 'bg-background overflow-y-auto overscroll-contain',
                  )}
                >
                  {code}
                </div>
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function ProblemCode({
  data,
  draftRef,
  testsRef,
  session,
  unavailable,
  wide,
  language,
  languages,
  onRequestLanguage,
  onSelectLanguage,
  onShowCode,
  onOpenHistory,
}: {
  data: ProblemDetail;
  draftRef: Ref<DraftEditorHandle>;
  testsRef: Ref<RunWorkbenchHandle>;
  session: UseQueryResult<AuthSessionData>;
  unavailable: boolean;
  wide: boolean;
  language: PublicProblemLanguage | undefined;
  languages: UseQueryResult<PublicProblemLanguage[]>;
  onRequestLanguage: (languageId: string) => void;
  onSelectLanguage: (languageId: string) => void;
  onShowCode: () => void;
  onOpenHistory: (id: string) => void;
}) {
  const [consoleCollapsed, setConsoleCollapsed] = useState(false);
  const { submissionId } = useSearch({ from: '/_site/problems/$slug' });
  const returnTo = useLocation({ select: (location) => location.href });
  // ACM 与核心代码都可以作答：核心代码的前缀与驱动代码在服务端合并，编辑器里只有用户自己的代码。
  // 题目开放了语言就能作答；平台能不能判由服务端在提交时回答，前端不维护语言名单。
  const supported = language !== undefined;
  const user = session.data?.authenticated ? session.data.user : undefined;
  const editableIdentity =
    user && user.status === 'ACTIVE' && !user.passwordChangeRequired && supported;
  const notice = session.isPending
    ? '正在确认登录状态…'
    : session.isError
      ? '登录状态暂时无法确认，代码已暂停编辑。请重试。'
      : user?.passwordChangeRequired
        ? '请修改密码后继续编写代码。'
        : user?.status === 'DISABLED'
          ? '当前账号不可用，代码为只读预览。'
          : !user
            ? null
            : !supported
              ? languages.isPending
                ? '正在检查可用语言…'
                : languages.isError
                  ? '可用语言暂时无法确认，请重试。'
                  : '此题目暂时没有就绪的作答语言。'
              : null;
  const fileName = language ? sourceFileName(language.id, data.codeMode) : undefined;
  const header = language ? (
    <>
      <SelectField
        label="作答语言"
        labelPlacement="hidden"
        items={(languages.data ?? []).map((item) => ({ value: item.id, label: item.displayName }))}
        value={language.id}
        onValueChange={onRequestLanguage}
      />
      <span
        className="text-foreground/75 hidden min-w-0 items-center gap-1.5 lg:flex"
        title={fileName}
      >
        <FileCode2 className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate font-mono">{fileName}</span>
      </span>
    </>
  ) : null;
  const noticeBar = notice ? (
    <div
      className="text-default-foreground flex shrink-0 flex-wrap items-center gap-2 px-4 py-2 text-xs"
      role="status"
    >
      {notice ? <span>{notice}</span> : null}
      {languages.isError ? (
        <Button variant="outline" onPress={() => void languages.refetch()}>
          重试可用语言
        </Button>
      ) : null}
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

  if (!(editableIdentity && language)) {
    return (
      <Pane label="代码" className={cn(!wide && 'h-[clamp(15rem,52dvh,28rem)] flex-none')}>
        {language ? <PaneHeader start={header} /> : null}
        {noticeBar}
        {!session.isPending && language?.starterCode ? (
          <SourceEditor
            value={language?.starterCode ?? ''}
            onChange={() => undefined}
            languageId={language?.id ?? ''}
            languageName={language?.displayName ?? ''}
            readOnly
          />
        ) : null}
      </Pane>
    );
  }

  const submissionProblem = { ...data, allowedLanguages: [language] };
  const disabled = session.isError || unavailable;

  return (
    <DraftEditor
      key={`${user.id}:${data.problemId}:${language.id}`}
      userId={user.id}
      problemId={data.problemId}
      languageId={language.id}
      languageName={language.displayName}
      codeMode={data.codeMode}
      starterCode={language.starterCode}
      readOnly={session.isError || unavailable}
      compact={!wide}
      ref={draftRef}
      onSelectLanguage={onSelectLanguage}
      onShowCode={onShowCode}
      toolbarStart={header}
      renderSubmission={(source) => (
        <CustomRunWorkbench
          ref={testsRef}
          userId={user.id}
          problem={submissionProblem}
          source={source}
          disabled={disabled}
          wide={wide}
          {...(wide
            ? { dock: { collapsed: consoleCollapsed, onCollapsedChange: setConsoleCollapsed } }
            : {})}
          showSubmissionFirst={() => {
            try {
              return Boolean(
                submissionId || loadRecovery(recoveryKey(user.id, data.problemId, language.id)),
              );
            } catch {
              return true;
            }
          }}
          renderSubmission={(controls) => (
            <SubmissionPanel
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
      layout={(editor: ReactNode, submission: ReactNode, compactTests) => (
        <EditorSplit
          orientation="vertical"
          layout={wide ? (consoleCollapsed ? 'dock' : 'split') : compactTests ? 'second' : 'stack'}
          label="调整代码与测试区的高度"
          storageKey="cherry-oj.problem-split.rows"
          defaultRatio={0.59}
          min={0.3}
          max={0.85}
          className={wide ? 'flex-1' : 'shrink-0'}
          first={
            <Pane label="代码" className={cn(!wide && 'h-[clamp(15rem,52dvh,28rem)] flex-none')}>
              {noticeBar}
              {editor}
            </Pane>
          }
          second={
            <Pane
              label="测试"
              className={cn(
                (!wide || consoleCollapsed) && 'border-border border-t',
                !wide && 'overflow-visible',
              )}
            >
              {submission}
            </Pane>
          }
        />
      )}
    />
  );
}
