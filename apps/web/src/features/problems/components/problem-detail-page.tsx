import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useSearch } from '@tanstack/react-router';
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
import { type ReactNode, type Ref, useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { EditorSplit } from '@/components/editors/editor-split';
import { RequestState } from '@/components/request-state';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
import { cn } from '@/lib/utils';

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

const readingTabClass =
  'h-full rounded-none px-1.5 data-active:bg-transparent data-active:shadow-none';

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
              <Button variant="outline" onClick={() => void problem.refetch()} size="lg">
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
  // 题目没有版本：管理员改了题面，学生刷新后看到的就是新题面；本机草稿按题目保存，不受影响。
  const [pane, setPane] = useState<'statement' | 'code'>('statement');
  const [focusEditing, setFocusEditing] = useState(false);
  const [selectedLanguageId, setSelectedLanguageId] = useState<string>();
  const wide = useWorkbenchMedia('(min-width: 1024px)');
  const draftEditor = useRef<DraftEditorHandle>(null);
  const tests = useRef<RunWorkbenchHandle>(null);
  const headerTarget = useContext(ProblemHeaderTarget);
  const identity = useQuery({ ...sessionQueryOptions(), refetchInterval: 15_000 });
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
  const historySearch = useSearch({ from: '/_site/problems/$slug' });
  const navigate = useNavigate({ from: '/problems/$slug' });
  const languages = useQuery(readyLanguagesQuery(data.slug));
  const readyLanguages = languages.isError ? undefined : languages.data;
  const language =
    readyLanguages?.find((item) => item.id === selectedLanguageId) ?? readyLanguages?.[0];
  const selectLanguage = (languageId: string) => {
    if (readyLanguages?.some((item) => item.id === languageId)) setSelectedLanguageId(languageId);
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
        className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-ring inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 outline-none focus-visible:outline-2"
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        题库
      </Link>
      <ChevronRight className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
      <ProblemCatalogSwitcher
        catalog={historySearch.catalog ?? defaultProblemCatalogSearch}
        slug={data.slug}
        title={data.title}
        recent={!historySearch.catalog}
      />
    </nav>
  );
  const statement = (
    <Tabs
      value={historySearch.tab ?? 'statement'}
      onValueChange={(value) => {
        void navigate({
          search: (previous) => ({
            ...previous,
            tab: value === 'submissions' ? 'submissions' : 'statement',
          }),
          replace: true,
        });
      }}
      className="min-h-0 min-w-0 flex-1"
    >
      <div className="border-border bg-muted flex h-12 shrink-0 items-center border-b px-3 sm:px-4">
        <TabsList
          aria-label="题目内容"
          variant="line"
          className="h-full w-full min-w-0 flex-nowrap justify-start gap-4 p-0"
        >
          <TabsTrigger value="statement" className={cn('min-h-9 flex-none px-3', readingTabClass)}>
            <BookOpen aria-hidden="true" />
            题目描述
          </TabsTrigger>
          <TabsTrigger
            value="submissions"
            className={cn('min-h-9 flex-none px-3', readingTabClass)}
          >
            <History aria-hidden="true" />
            提交记录
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent
        keepMounted
        value="statement"
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain text-sm"
      >
        {unavailable ? (
          <p role="alert" className="text-muted-foreground p-4">
            题目状态暂时无法确认，请刷新页面。历史代码仍可复制。
          </p>
        ) : (
          <ProblemStatement
            data={data}
            onChooseSample={canChooseSample && language ? chooseSample : undefined}
          />
        )}
      </TabsContent>
      <TabsContent
        value="submissions"
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain text-sm"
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
      </TabsContent>
    </Tabs>
  );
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
          onClick={() => setFocusEditing((focused) => !focused)}
        >
          {focusEditing ? <Columns2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          {focusEditing ? '显示题面' : '专注编辑'}
        </Button>
      ) : (
        <TabsList
          aria-label="答题区域"
          variant="line"
          className="w-fit shrink-0 flex-nowrap gap-0 p-0"
        >
          <TabsTrigger value="statement" className="min-h-9 flex-none gap-1 px-2.5">
            <BookOpen className="hidden min-[380px]:block" aria-hidden="true" />
            题目
          </TabsTrigger>
          <TabsTrigger value="code" className="min-h-9 flex-none gap-1 px-2.5">
            <Code2 className="hidden min-[380px]:block" aria-hidden="true" />
            代码
          </TabsTrigger>
        </TabsList>
      )}
    </div>
  );

  // 视口和专注模式只调整容器。编辑器、测试会话及题面滚动区保持挂载。
  return (
    <Tabs
      value={pane}
      onValueChange={(value) => setPane(value === 'code' ? 'code' : 'statement')}
      className="h-full min-h-0 min-w-0"
    >
      <div className="bg-muted flex min-h-0 flex-1 flex-col">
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
                <TabsContent
                  keepMounted
                  value="statement"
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
                </TabsContent>
              }
              second={
                <TabsContent
                  keepMounted
                  value="code"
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
                </TabsContent>
              }
            />
          </div>
        </div>
      </div>
    </Tabs>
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
      <Select
        value={language.id}
        onValueChange={(value) => {
          if (value) onRequestLanguage(value);
        }}
      >
        <SelectTrigger size="sm" className="w-auto max-w-full" aria-label="作答语言">
          <SelectValue className="truncate" title={language.displayName}>
            {language.displayName}
          </SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {languages.data?.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.displayName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span
        className="text-foreground/75 hidden min-w-0 items-center gap-1.5 lg:flex"
        title={fileName}
      >
        <FileCode2 className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate font-mono">{fileName}</span>
      </span>
    </>
  ) : null;
  const showLogin = !session.isPending && !session.isError && !user;
  const noticeBar =
    notice || showLogin ? (
      <div
        className="text-secondary-foreground flex shrink-0 flex-wrap items-center gap-2 px-4 py-2 text-xs"
        role="status"
      >
        {notice ? <span>{notice}</span> : null}
        {languages.isError ? (
          <Button variant="outline" onClick={() => void languages.refetch()}>
            重试可用语言
          </Button>
        ) : null}
        {session.isError ? (
          <Button variant="outline" onClick={() => void session.refetch()}>
            重试登录状态
          </Button>
        ) : user?.passwordChangeRequired ? (
          <Link
            to="/account/password"
            search={{ returnTo }}
            className={buttonVariants({ size: 'default' })}
          >
            修改密码后继续
          </Link>
        ) : showLogin ? (
          <Link to="/login" search={{ returnTo }} className={buttonVariants({ size: 'default' })}>
            登录后编写代码
          </Link>
        ) : null}
      </div>
    ) : null;

  if (!(editableIdentity && language)) {
    return (
      <Pane label="代码" className={cn(!wide && 'h-[clamp(15rem,52dvh,28rem)] flex-none')}>
        {language ? <PaneHeader start={header} /> : null}
        {noticeBar}
        <SourceEditor
          value={language?.starterCode ?? ''}
          onChange={() => undefined}
          languageId={language?.id ?? ''}
          languageName={language?.displayName ?? ''}
          readOnly
        />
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
