import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowLeft, ArrowRightToLine, ChevronRight, FileCode2, RefreshCw } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { SourceCopyButton } from '@/components/ui/copy-button';
import { DataList, dataListRowLinkClasses } from '@/components/ui/data-list';
import { IconButton } from '@/components/ui/icon-button';
import { SelectField } from '@/components/ui/select';
import { TextEditor } from '@/components/ui/text-editor';
import { Heading, Text } from '@/components/ui/typography';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import { editorSyntax, languageName } from '@/features/languages/language';
import type { ProblemDetail, PublicProblemLanguage, SubmissionSourceData } from '@/generated/api';
import { cn } from '@/lib/utils';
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
      <AsyncState variant="loading" title="正在确认登录状态…" progressLabel="正在确认登录状态">
        {null}
      </AsyncState>
    );
  if (session.isError)
    return (
      <AsyncState
        variant="error"
        title="登录状态暂时无法确认。"
        live="polite"
        action={
          <Button size="sm" variant="secondary" onClick={() => void session.refetch()}>
            重试
          </Button>
        }
      >
        {null}
      </AsyncState>
    );
  const user = session.data?.authenticated ? session.data.user : undefined;
  if (!user)
    return (
      <AsyncState
        variant="unauthorized"
        title="提交记录仅本人可见"
        action={
          <Link
            to="/login"
            search={{ returnTo }}
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            登录后查看提交记录
          </Link>
        }
      >
        {null}
      </AsyncState>
    );
  if (user.status !== 'ACTIVE')
    return (
      <AsyncState variant="unauthorized" title="当前账号不可用，请重新登录。">
        {null}
      </AsyncState>
    );
  if (user.passwordChangeRequired)
    return (
      <AsyncState
        variant="unauthorized"
        title="当前账号需要修改密码"
        action={
          <Link
            to="/account/password"
            search={{ returnTo }}
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            修改密码后查看提交记录
          </Link>
        }
      >
        {null}
      </AsyncState>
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
      <div className="border-border-soft bg-panel sticky top-0 z-10 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b px-4 py-2">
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
            <Text as="span" size="xs" tone="meta" className="tabular-nums">
              {shown.pagination.totalElements} 条
            </Text>
          ) : null}
          <IconButton
            ref={refreshButton}
            size="md"
            shape="square"
            label="刷新"
            disabled={list.isFetching}
            onClick={() => void list.refetch()}
          >
            <RefreshCw
              aria-hidden="true"
              className={list.isFetching ? 'motion-safe:animate-spin' : undefined}
            />
          </IconButton>
        </div>
      </div>
      {list.isPending ? (
        <AsyncState variant="loading" title="正在加载提交记录…" progressLabel="正在加载提交记录">
          {null}
        </AsyncState>
      ) : null}
      {list.isError ? (
        <p className="text-fg-2 p-4" role="alert">
          {list.error.message} 可点击刷新重试。
        </p>
      ) : null}
      {shown?.items.length === 0 ? (
        <AsyncState
          variant="empty"
          title={
            shown.pagination.totalElements > 0
              ? '本页没有记录，请返回第一页。'
              : search.historyVerdict
                ? '没有符合条件的提交。'
                : '本题还没有提交记录。'
          }
          action={
            shown.pagination.page > 1 || search.historyVerdict ? (
              <div className="flex min-w-0 flex-wrap justify-center gap-2">
                {shown.pagination.page > 1 ? (
                  <Button size="sm" variant="secondary" onClick={() => change({ historyPage: 1 })}>
                    返回第一页
                  </Button>
                ) : null}
                {search.historyVerdict ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => change({ historyVerdict: undefined, historyPage: 1 })}
                  >
                    清除筛选
                  </Button>
                ) : null}
              </div>
            ) : undefined
          }
        >
          {null}
        </AsyncState>
      ) : null}
      {shown ? (
        <div className="pb-3">
          {shown.items.length > 0 ? (
            <DataList
              caption="本题提交记录"
              align="spread"
              rowInteractive
              className="[&_ul]:divide-border-soft [&_li]:rounded-none [&_li]:px-4 [&_ul]:space-y-0 [&_ul]:divide-y [&>div]:rounded-none [&>div]:border-0 [&>div]:bg-transparent [&>div]:p-0 [&>div]:shadow-none"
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
                  leading: (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'block size-2 shrink-0',
                        row.status !== 'DONE'
                          ? 'rounded-circle border-warning border bg-transparent'
                          : row.verdict === 'AC'
                            ? 'rounded-circle bg-success'
                            : 'bg-danger rounded-[2px]',
                      )}
                    />
                  ),
                  title: (
                    <span className="flex min-w-0 items-center justify-between gap-2 py-0.5 whitespace-normal">
                      <span className="grid min-w-0 gap-0.5">
                        <button
                          id={entryId}
                          type="button"
                          aria-describedby={`${entryId}-metadata`}
                          className={cn(
                            dataListRowLinkClasses,
                            'font-body w-fit min-w-0 cursor-pointer bg-transparent p-0 text-left',
                          )}
                          onClick={() => {
                            setOpenedFromRow(row.id);
                            change({ historySubmissionId: row.id });
                          }}
                        >
                          <span>{label}</span>
                        </button>
                        <span
                          id={`${entryId}-metadata`}
                          className="text-fg-meta flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums"
                        >
                          <span className="min-w-0 wrap-anywhere">{lang}</span>
                          <time dateTime={row.createdAt} title={fullHistoryTime.format(created)}>
                            {historyTime.format(created)}
                          </time>
                          <span className="font-mono">#{row.id.slice(-8)}</span>
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" className="text-fg-meta size-3.5 shrink-0" />
                    </span>
                  ),
                };
              }}
            />
          ) : null}
          {shown.pagination.totalPages > 1 ? (
            <nav
              aria-label="提交记录分页"
              className="border-border-soft text-fg-meta flex flex-wrap items-center justify-between gap-3 border-t px-4 pt-3 text-xs"
            >
              <Button
                size="sm"
                variant="secondary"
                disabled={shown.pagination.page <= 1}
                onClick={() => change({ historyPage: shown.pagination.page - 1 })}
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
                size="sm"
                variant="secondary"
                disabled={shown.pagination.page >= shown.pagination.totalPages}
                onClick={() => change({ historyPage: shown.pagination.page + 1 })}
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
        if (value.problemId !== problem.problemId) throw new Error('该提交不属于当前题目。');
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
      <div className="border-border-soft bg-panel sticky top-0 z-10 min-w-0 border-b px-3 py-2">
        <Button ref={backButton} size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          返回提交记录
        </Button>
      </div>
      <div className="grid min-w-0 gap-4 px-4 py-4 sm:gap-5 sm:py-5">
        {result.isPending ? (
          <p className="text-fg-muted" role="status">
            正在读取结果…
          </p>
        ) : null}
        {result.data && !denied ? (
          <SubmissionResult
            value={result.data}
            language={languageName(problem, result.data.languageId)}
          />
        ) : null}
        {result.isError ? (
          <div className="space-y-2">
            <p role="alert">{result.error.message}</p>
            <Button size="sm" variant="secondary" onClick={() => void result.refetch()}>
              重试结果
            </Button>
          </div>
        ) : null}
        {code || source.isPending || source.isError ? (
          <section
            aria-labelledby={sourceHeadingId}
            className="border-border-soft bg-surface-subtle rounded-item min-w-0 overflow-hidden border"
          >
            <header className="border-border-soft bg-panel flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <FileCode2 className="text-fg-meta size-4 shrink-0" aria-hidden="true" />
                <Heading id={sourceHeadingId} size="sm">
                  历史代码
                </Heading>
                <Badge variant="ghost" className="text-fg-meta px-1">
                  只读
                </Badge>
              </div>
              {code ? (
                <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
                  <SourceCopyButton value={code.source} label="复制历史代码" />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canUseSource}
                    onClick={() => {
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
              <Text size="sm" tone="meta" className="px-3 py-4" role="status">
                正在读取历史代码…
              </Text>
            ) : null}
            {source.isError ? (
              <div className="grid justify-items-start gap-2 p-3">
                <p role="alert" className="text-danger text-sm">
                  {source.error.message}
                </p>
                <Button size="sm" variant="secondary" onClick={() => void source.refetch()}>
                  重试代码
                </Button>
              </div>
            ) : null}
            {code ? (
              <>
                {loadHint ? (
                  <Text size="xs" tone="meta" className="border-border-soft border-b px-3 py-2">
                    {loadHint}
                  </Text>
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
