import { Button, buttonVariants, Chip, cn, Tooltip, Typography } from '@heroui/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowLeft, ArrowRightToLine, ChevronRight, FileCode2, RefreshCw } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { CopyButton } from '@/components/copy-button';
import { TextEditor } from '@/components/editors/text-editor';
import { ProblemResults } from '@/components/problem-results';
import { RequestState } from '@/components/request-state';
import { SelectField } from '@/components/select-field';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import { editorSyntax, languageName } from '@/features/languages/language';
import type { ProblemDetail, PublicProblemLanguage, SubmissionSourceData } from '@/generated/api';
import { verdictLabels } from '@/lib/verdict-labels';

import {
  getHistorySource,
  historyKeys,
  type HistorySearch,
  isPrivateAccessError,
  listProblemSubmissions,
  verdictSchema,
  withHistoryIdentity,
} from './submission-history-api';
import { SubmissionResult } from './submission-panel';
import { getSubmission } from './submissions-api';

export type HistoryLoad = { userId: string; source: SubmissionSourceData };

type Props = {
  problem: ProblemDetail;
  canLoad: boolean;
  readyLanguages: readonly PublicProblemLanguage[];
  activeLanguageId: string | undefined;
  onSelectLanguage: (id: string) => void;
  onLoad: (value: HistoryLoad) => void;
};

const historyTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const fullHistoryTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'long',
  timeStyle: 'short',
});

export function SubmissionHistoryPanel(props: Props) {
  const session = useQuery(sessionQueryOptions());
  const returnTo = useLocation({ select: (location) => location.href });
  if (session.isPending)
    return (
      <RequestState variant="loading" title="正在确认登录状态…" progressLabel="正在确认登录状态">
        {null}
      </RequestState>
    );
  if (session.isError)
    return (
      <RequestState
        variant="error"
        title="登录状态暂时无法确认。"
        live="polite"
        action={
          <Button variant="outline" onPress={() => void session.refetch()}>
            重试
          </Button>
        }
      >
        {null}
      </RequestState>
    );
  const user = session.data?.authenticated ? session.data.user : undefined;
  if (!user)
    return (
      <RequestState
        variant="unauthorized"
        title="提交记录仅本人可见"
        action={
          <Link
            to="/login"
            search={{ returnTo }}
            className={buttonVariants({ variant: 'outline', size: 'md' })}
          >
            登录后查看提交记录
          </Link>
        }
      >
        {null}
      </RequestState>
    );
  if (user.status !== 'ACTIVE')
    return (
      <RequestState variant="unauthorized" title="当前账号不可用，请重新登录。">
        {null}
      </RequestState>
    );
  if (user.passwordChangeRequired)
    return (
      <RequestState
        variant="unauthorized"
        title="当前账号需要修改密码"
        action={
          <Link
            to="/account/password"
            search={{ returnTo }}
            className={buttonVariants({ variant: 'outline', size: 'md' })}
          >
            修改密码后查看提交记录
          </Link>
        }
      >
        {null}
      </RequestState>
    );
  return <OwnedHistory key={`${user.id}:${props.problem.problemId}`} {...props} userId={user.id} />;
}

function OwnedHistory({ userId, ...props }: Props & { userId: string }) {
  const client = useQueryClient();
  const search = useSearch({ from: '/_site/problems/$slug' });
  const navigate = useNavigate({ from: '/problems/$slug' });
  const listId = useId();
  const [openedFromRow, setOpenedFromRow] = useState<string>();
  const returnFocusId = useRef<string>(undefined);
  const listRegion = useRef<HTMLDivElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const change = (patch: Partial<HistorySearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...patch }), replace: true });
  const problemId = props.problem.problemId;
  useEffect(
    () => () => {
      const queryKey = historyKeys.all(userId, problemId);
      void client.cancelQueries({ queryKey });
      client.removeQueries({ queryKey });
    },
    [client, userId, problemId],
  );
  const list = useQuery({
    queryKey: [
      ...historyKeys.all(userId, problemId),
      'list',
      search.historyPage ?? 1,
      search.historyVerdict,
    ],
    queryFn: ({ signal }) =>
      withHistoryIdentity(client, userId, () =>
        listProblemSubmissions(userId, problemId, search, signal),
      ),
    enabled: !search.historySubmissionId,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const shown = isPrivateAccessError(list.error) ? undefined : list.data;
  useEffect(() => {
    if (search.historySubmissionId || list.isPending || !returnFocusId.current) return;
    const target = document.getElementById(`${listId}-${returnFocusId.current}`);
    returnFocusId.current = undefined;
    const active = document.activeElement;
    if (active && active !== document.body && !listRegion.current?.contains(active)) return;
    (target ?? refreshButton.current)?.focus();
  }, [list.isPending, listId, search.historySubmissionId, shown]);

  const detailId = search.historySubmissionId;
  if (detailId)
    return (
      <HistoryDetail
        key={detailId}
        {...props}
        userId={userId}
        id={detailId}
        focusBackOnOpen={detailId === openedFromRow}
        onBack={() => {
          setOpenedFromRow(undefined);
          returnFocusId.current = detailId;
          change({ historySubmissionId: undefined });
        }}
      />
    );
  return (
    <div ref={listRegion} className="min-w-0">
      <div className="border-border bg-background sticky top-0 z-10 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b px-4 py-2">
        <SelectField
          label="判定"
          labelPlacement="hidden"
          className="relative"
          value={search.historyVerdict ?? 'ALL'}
          items={[
            { value: 'ALL', label: '全部判定' },
            ...verdictSchema.options.map((value) => ({
              value,
              label: `${value} · ${verdictLabels[value]}`,
            })),
          ]}
          onValueChange={(value) =>
            change({
              historyVerdict: value === 'ALL' ? undefined : verdictSchema.parse(value),
              historyPage: 1,
            })
          }
        />
        <div className="flex min-w-0 items-center gap-1.5">
          {shown ? (
            <span className="text-muted min-w-0 text-xs tabular-nums">
              {shown.pagination.totalElements} 条
            </span>
          ) : null}
          <Tooltip delay={500} closeDelay={0}>
            <Button
              ref={refreshButton}
              isDisabled={list.isFetching}
              onPress={() => void list.refetch()}
              aria-label="刷新"
              variant="ghost"
              isIconOnly={!list.isError}
            >
              <RefreshCw
                aria-hidden="true"
                className={list.isFetching ? 'motion-safe:animate-spin' : undefined}
              />
              {list.isError ? '刷新' : null}
            </Button>
            <Tooltip.Content>刷新</Tooltip.Content>
          </Tooltip>
        </div>
      </div>
      {list.isPending ? (
        <RequestState variant="loading" title="正在加载提交记录…" progressLabel="正在加载提交记录">
          {null}
        </RequestState>
      ) : null}
      {list.isError ? (
        <Typography type="body-sm" className="p-4" role="alert">
          {list.error.message}
        </Typography>
      ) : null}
      {shown?.items.length === 0 ? (
        <RequestState
          variant="empty"
          title={
            shown.pagination.totalElements > 0
              ? '本页没有记录。'
              : search.historyVerdict
                ? '没有符合条件的提交。'
                : '本题还没有提交记录。'
          }
          action={
            shown.pagination.page > 1 || search.historyVerdict ? (
              <div className="flex min-w-0 flex-wrap justify-center gap-2">
                {shown.pagination.page > 1 ? (
                  <Button variant="outline" onPress={() => change({ historyPage: 1 })}>
                    返回第一页
                  </Button>
                ) : null}
                {search.historyVerdict ? (
                  <Button
                    variant="outline"
                    onPress={() => change({ historyVerdict: undefined, historyPage: 1 })}
                  >
                    清除筛选
                  </Button>
                ) : null}
              </div>
            ) : undefined
          }
        >
          {null}
        </RequestState>
      ) : null}
      {shown ? (
        <div className="pb-3">
          {shown.items.length > 0 ? (
            <ProblemResults
              caption="本题提交记录"
              className="[&_ul]:divide-border [&_li]:p-0"
              rows={shown.items}
              rowKey={(row) => row.id}
              renderRow={(row) => {
                const label = row.verdict
                  ? `${row.verdict} · ${verdictLabels[row.verdict]}`
                  : row.status === 'JUDGING'
                    ? '正在判题'
                    : '等待判题';
                const lang = languageName(props.problem, row.languageId);
                const created = new Date(row.createdAt);
                const entryId = `${listId}-${row.id}`;
                return {
                  title: (
                    <Button
                      variant="ghost"
                      id={entryId}
                      type="button"
                      aria-labelledby={`${entryId}-verdict`}
                      aria-describedby={`${entryId}-metadata`}
                      fullWidth
                      className="h-auto gap-3 px-4 py-3 text-left whitespace-normal focus-visible:-outline-offset-2"
                      onPress={() => {
                        setOpenedFromRow(row.id);
                        change({ historySubmissionId: row.id });
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'block size-2 shrink-0',
                          row.status !== 'DONE'
                            ? 'border-warning rounded-full border bg-transparent'
                            : row.verdict === 'AC'
                              ? 'bg-success rounded-full'
                              : 'bg-danger rounded-xs',
                        )}
                      />
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <span id={`${entryId}-verdict`}>{label}</span>
                        <span
                          id={`${entryId}-metadata`}
                          className="text-muted flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums"
                        >
                          <span className="min-w-0 wrap-anywhere">{lang}</span>
                          <time dateTime={row.createdAt} title={fullHistoryTime.format(created)}>
                            {historyTime.format(created)}
                          </time>
                          <span className="font-mono">#{row.id.slice(-8)}</span>
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" className="text-muted size-3.5 shrink-0" />
                    </Button>
                  ),
                };
              }}
            />
          ) : null}
          {shown.pagination.totalPages > 1 ? (
            <nav
              aria-label="提交记录分页"
              className="border-border text-muted flex flex-wrap items-center justify-between gap-3 border-t px-4 pt-3 text-xs"
            >
              <Button
                variant="outline"
                isDisabled={shown.pagination.page <= 1}
                onPress={() => change({ historyPage: shown.pagination.page - 1 })}
              >
                上一页
              </Button>
              <span aria-hidden="true" className="font-mono">
                {shown.pagination.page} / {shown.pagination.totalPages}
              </span>
              <span className="sr-only">
                第 {shown.pagination.page} 页，共 {shown.pagination.totalPages} 页
              </span>
              <Button
                variant="outline"
                isDisabled={shown.pagination.page >= shown.pagination.totalPages}
                onPress={() => change({ historyPage: shown.pagination.page + 1 })}
              >
                下一页
              </Button>
            </nav>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function HistoryDetail({
  userId,
  id,
  onBack,
  focusBackOnOpen,
  problem,
  canLoad,
  readyLanguages,
  activeLanguageId,
  onSelectLanguage,
  onLoad,
}: Props & { userId: string; id: string; onBack: () => void; focusBackOnOpen: boolean }) {
  const client = useQueryClient();
  const backButton = useRef<HTMLButtonElement>(null);
  const sourceHeadingId = useId();
  useEffect(() => {
    if (focusBackOnOpen) backButton.current?.focus();
  }, [focusBackOnOpen]);
  const result = useQuery({
    queryKey: [...historyKeys.all(userId, problem.problemId), 'result', id],
    queryFn: ({ signal }) =>
      withHistoryIdentity(client, userId, async () => {
        const value = await getSubmission(id, signal);
        if (value.id !== id || value.problemId !== problem.problemId)
          throw new Error('该提交不属于当前题目。');
        return value;
      }),
    gcTime: 0,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === 'DONE' || query.state.error ? false : 2000,
  });
  const source = useQuery({
    queryKey: [...historyKeys.all(userId, problem.problemId), 'source', id],
    queryFn: ({ signal }) =>
      withHistoryIdentity(client, userId, () =>
        getHistorySource(userId, problem.problemId, id, signal),
      ),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const denied = isPrivateAccessError(source.error) || isPrivateAccessError(result.error);
  const code = denied ? undefined : source.data;
  const targetLanguage = readyLanguages.find((item) => item.id === code?.languageId);
  const switchTo = canLoad && targetLanguage?.id !== activeLanguageId ? targetLanguage : undefined;
  const canUseSource =
    canLoad &&
    targetLanguage !== undefined &&
    !result.isError &&
    result.data?.languageId === targetLanguage.id;
  let loadHint: string | undefined;
  if (code) {
    if (!canLoad) loadHint = '当前题目或作答语言暂不可编辑。';
    else if (!targetLanguage)
      loadHint = `${languageName(problem, code.languageId)} 暂不可作答，可以复制历史代码。`;
    else if (result.data && result.data.languageId !== code.languageId)
      loadHint = '历史代码与提交语言不一致，请重新打开这条记录。';
    else if (switchTo) loadHint = '切换作答语言后，可确认载入这份历史代码。';
  }
  return (
    <section aria-label="历史提交详情" className="min-w-0">
      <div className="border-border bg-background sticky top-0 z-10 min-w-0 border-b px-3 py-2">
        <Button ref={backButton} variant="ghost" onPress={onBack}>
          <ArrowLeft aria-hidden="true" />
          返回提交记录
        </Button>
      </div>
      <div className="grid min-w-0 gap-4 px-4 py-4 sm:gap-5 sm:py-5">
        {result.isPending ? (
          <Typography type="body-sm" color="muted" role="status">
            正在读取结果…
          </Typography>
        ) : null}
        {result.data && !denied ? (
          <SubmissionResult
            value={result.data}
            language={languageName(problem, result.data.languageId)}
          />
        ) : null}
        {result.isError ? (
          <div className="space-y-2">
            <Typography type="body-sm" role="alert">
              {result.error.message}
            </Typography>
            <Button variant="outline" onPress={() => void result.refetch()}>
              重试结果
            </Button>
          </div>
        ) : null}
        {code || source.isPending || source.isError ? (
          <section
            aria-labelledby={sourceHeadingId}
            className="border-border bg-surface-secondary min-w-0 overflow-hidden rounded-md border"
          >
            <header className="border-border bg-background flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <FileCode2 className="text-muted size-4 shrink-0" aria-hidden="true" />
                <Typography
                  id={sourceHeadingId}
                  type="body-sm"
                  weight="semibold"
                  render={({ children, ...props }) => <h2 {...props}>{children}</h2>}
                >
                  历史代码
                </Typography>
                <Chip size="sm" variant="tertiary">
                  只读
                </Chip>
              </div>
              {code ? (
                <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
                  <CopyButton value={code.source} label="复制历史代码" />
                  <Button
                    variant="outline"
                    isDisabled={!canUseSource}
                    onPress={() => {
                      if (switchTo) onSelectLanguage(switchTo.id);
                      else onLoad({ userId, source: code });
                    }}
                  >
                    <ArrowRightToLine aria-hidden="true" />
                    {switchTo ? `切换到 ${switchTo.displayName}` : '载入编辑器'}
                  </Button>
                </div>
              ) : null}
            </header>
            {source.isPending ? (
              <Typography type="body-sm" color="muted" role="status" className="min-w-0 px-3 py-4">
                正在读取历史代码…
              </Typography>
            ) : null}
            {source.isError ? (
              <div className="grid justify-items-start gap-2 p-3">
                <Typography type="body-sm" role="alert" className="text-danger-soft-foreground">
                  {source.error.message}
                </Typography>
                <Button variant="outline" onPress={() => void source.refetch()}>
                  重试代码
                </Button>
              </div>
            ) : null}
            {code ? (
              <>
                {loadHint ? (
                  <Typography
                    type="body-xs"
                    color="muted"
                    className="border-border min-w-0 border-b px-3 py-2"
                  >
                    {loadHint}
                  </Typography>
                ) : null}
                <TextEditor
                  value={code.source}
                  onChange={() => undefined}
                  readOnly
                  language={editorSyntax(code.languageId)}
                  size="auto"
                  className="rounded-none border-0 bg-transparent"
                  aria-label="历史提交代码"
                />
              </>
            ) : null}
          </section>
        ) : null}
      </div>
    </section>
  );
}
