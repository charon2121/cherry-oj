import { Button, buttonVariants } from '@heroui/react';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { RequestState } from '@/components/request-state';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import { languageDirectoryQuery, languageLabels } from '@/features/languages/language-directory';
import type {
  ProblemDetail,
  PublicProblemLanguage,
  SubmissionData,
  SubmissionSourceData,
} from '@/generated/api';

import { HistoryDetail } from './history-detail';
import { clearFilters, hasFilters, HistoryFilters } from './history-filters';
import { HistoryRows } from './history-rows';
import {
  historyKeys,
  historyParams,
  type HistorySearch,
  isPrivateAccessError,
  listProblemSubmissions,
  withHistoryIdentity,
} from './submission-history-api';

export type HistoryLoad = { userId: string; source: SubmissionSourceData; result: SubmissionData };

export type HistoryEditor = {
  problem: ProblemDetail;
  canLoad: boolean;
  readyLanguages: readonly PublicProblemLanguage[];
  activeLanguageId: string | undefined;
  onSelectLanguage: (id: string) => void;
  onLoad: (value: HistoryLoad) => void;
  onCompare: (value: HistoryLoad) => void;
  onReturnResult: () => void;
  onAccessLost: () => void;
};

type Props = {
  search: HistorySearch;
  change: (patch: HistorySearch, push?: boolean) => void;
  editor?: HistoryEditor;
  fromResult?: boolean;
};

export function SubmissionHistoryPanel(editor: HistoryEditor) {
  const search = useSearch({ from: '/_site/problems/$slug' });
  const navigate = useNavigate({ from: '/problems/$slug' });
  return (
    <SubmissionHistory
      search={search}
      editor={editor}
      fromResult={
        !!editor.activeLanguageId &&
        !!search.historySubmissionId &&
        search.historyOrigin === 'result' &&
        search.submissionId === search.historySubmissionId
      }
      change={(patch, push) =>
        void navigate({
          search: (previous) => ({ ...previous, ...patch, historyOrigin: undefined }),
          replace: !push,
          resetScroll: false,
        })
      }
    />
  );
}

export function SubmissionHistory(props: Props) {
  const session = useQuery({
    ...sessionQueryOptions(),
    refetchInterval: props.editor ? false : 15000,
  });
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
  return (
    <OwnedHistory
      key={user.id + ':' + (props.editor?.problem.problemId ?? 'ALL')}
      {...props}
      userId={user.id}
    />
  );
}

function OwnedHistory({ userId, editor, search, change, fromResult }: Props & { userId: string }) {
  const client = useQueryClient();
  const router = useRouter();
  const problemId = editor?.problem.problemId;
  const page = search.historyPage ?? 1;
  const detailId = search.historySubmissionId;
  const listViewport = useRef<HTMLDivElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const position = useRef<{ id: string; top: number; page: number } | null>(null);
  const [lastViewed, setLastViewed] = useState<string>();
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState('');
  const stepRequest = useRef(0);
  useEffect(
    () => () => {
      const queryKey = historyKeys.all(userId, problemId);
      void client.cancelQueries({ queryKey });
      client.removeQueries({ queryKey });
    },
    [client, userId, problemId],
  );
  useEffect(
    () => () => {
      stepRequest.current++;
    },
    [detailId],
  );
  function pageOptions(n: number) {
    const filters = { ...search, historyPage: n };
    return queryOptions({
      queryKey: [
        ...historyKeys.all(userId, problemId),
        'list',
        historyParams(problemId, filters).toString(),
      ],
      queryFn: ({ signal }) =>
        withHistoryIdentity(client, userId, () =>
          listProblemSubmissions(userId, problemId, filters, signal),
        ),
      gcTime: 0,
      retry: false,
      staleTime: 0,
    });
  }
  const list = useQuery({
    ...pageOptions(page),
    enabled: !fromResult,
    refetchOnWindowFocus: !detailId,
    refetchInterval: (query) =>
      !detailId &&
      !query.state.error &&
      query.state.data?.items.some((item) => item.status !== 'DONE')
        ? 2500
        : false,
  });
  const shown = isPrivateAccessError(list.error) ? undefined : list.data;
  const items = shown?.items;
  const directory = useQuery(languageDirectoryQuery());
  const labels = languageLabels(directory.data, editor?.problem.allowedLanguages);
  // 历史记录可能包含已移除的语言，仍允许按原始编号筛选或清除深链中的筛选。
  for (const { languageId } of items ?? []) {
    if (!labels.has(languageId)) labels.set(languageId, languageId);
  }
  if (search.historyLanguage && !labels.has(search.historyLanguage)) {
    labels.set(search.historyLanguage, search.historyLanguage);
  }
  const languageName = (id: string) => labels.get(id) ?? id;
  const index = items?.findIndex((item) => item.id === detailId) ?? -1;

  // 只恢复本次列表的目标。路由或原生 focus 的自动滚动都不能代替恢复面板自身位置。
  useLayoutEffect(() => {
    if (detailId || list.isPending) return;
    const viewport = listViewport.current;
    if (!viewport) return;
    const saved = position.current;
    if (!saved) {
      viewport.scrollTop = 0;
      return;
    }
    position.current = null;
    const row = viewport.querySelector<HTMLButtonElement>(
      '[data-record-row="' + saved.id + '"] button',
    );
    if (!row) {
      refreshButton.current?.focus({ preventScroll: true });
      return;
    }
    viewport.scrollTop = saved.top;
    row.focus({ preventScroll: true });
    const area = viewport.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    if (bounds.top < area.top + 36 || bounds.bottom > area.bottom)
      viewport.scrollTop += bounds.top - area.top - (area.height - bounds.height) / 2;
  }, [detailId, list.isPending, page]);

  function open(row: SubmissionData) {
    position.current = { id: row.id, top: listViewport.current?.scrollTop ?? 0, page };
    setLastViewed(row.id);
    setMoveError('');
    setMoving(false);
    change({ historySubmissionId: row.id }, true);
  }
  async function step(direction: -1 | 1) {
    if (!items || index < 0 || moving) return;
    const token = ++stepRequest.current;
    let destination = page;
    let target = items[index + direction];
    setMoveError('');
    if (!target) {
      destination += direction;
      setMoving(true);
      try {
        const adjacent = await client.fetchQuery(pageOptions(destination));
        if (token !== stepRequest.current) return;
        target = direction < 0 ? adjacent.items.at(-1) : adjacent.items[0];
      } catch {
        if (token === stepRequest.current) setMoveError('无法读取相邻记录，请重试。');
        return;
      } finally {
        if (token === stepRequest.current) setMoving(false);
      }
    }
    if (!target || target.id === detailId) {
      setMoveError('记录已变化，请返回列表刷新。');
      return;
    }
    // 跨页后浏览器后退会回到入口页，仍需能定位到那一页的行。
    if (position.current?.page === destination) position.current.id = target.id;
    setLastViewed(target.id);
    change({ historySubmissionId: target.id, historyPage: destination });
  }

  if (detailId) {
    const back = () => {
      stepRequest.current++;
      if (fromResult && editor) {
        editor.onReturnResult();
        return;
      }
      if (position.current?.page === page) {
        router.history.back();
        return;
      }
      position.current = { id: detailId, page, top: 0 };
      change({ historySubmissionId: undefined });
    };
    const previous = index > 0 || (index === 0 && page > 1);
    const next =
      shown && index >= 0 && (index + 1 < shown.items.length || page < shown.pagination.totalPages);
    return (
      <HistoryDetail
        userId={userId}
        editor={editor}
        languageName={languageName}
        id={detailId}
        onBack={back}
        fromRow={!!lastViewed}
        listed={index >= 0}
        backLabel={fromResult ? '返回提交结果' : '返回提交记录'}
        onPrevious={previous ? () => void step(-1) : undefined}
        onNext={next ? () => void step(1) : undefined}
        moving={moving}
        error={moveError}
      />
    );
  }

  const filtered = hasFilters(search);
  const pagination = shown?.pagination;
  const empty = shown && !shown.items.length && !list.isError;
  const firstVisit = empty && !filtered && page === 1 && !pagination?.totalElements;
  return (
    <>
      {!firstVisit && (
        <HistoryFilters
          search={search}
          personal={!editor}
          languages={labels}
          onChange={change}
          total={pagination?.totalElements}
          refreshRef={refreshButton}
          fetching={list.isFetching}
          onRefresh={() => void list.refetch()}
        />
      )}
      <div ref={listViewport} className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
        {list.isPending && (
          <RequestState
            variant="loading"
            size="page"
            title="正在加载提交记录…"
            progressLabel="正在加载提交记录"
          >
            {null}
          </RequestState>
        )}
        {list.isError && (
          <RequestState
            variant="error"
            live="assertive"
            title={shown ? '刷新失败，仍显示上次加载的记录。' : list.error.message}
            action={
              <Button variant="outline" size="sm" onPress={() => void list.refetch()}>
                重试
              </Button>
            }
          >
            {null}
          </RequestState>
        )}
        {empty && (
          <RequestState
            variant="empty"
            size="page"
            live="polite"
            title={
              page > 1
                ? '本页没有记录。'
                : filtered
                  ? '没有符合条件的提交。'
                  : editor
                    ? '本题还没有提交记录。'
                    : '还没有提交记录。'
            }
            action={
              <>
                {page > 1 && (
                  <Button variant="outline" onPress={() => change({ historyPage: 1 })}>
                    返回第一页
                  </Button>
                )}
                {filtered && (
                  <Button variant="outline" onPress={() => change(clearFilters)}>
                    清除筛选
                  </Button>
                )}
                {firstVisit && !editor && (
                  <Link
                    to="/problems"
                    search={{ sort: 'UPDATED_DESC', size: 20 }}
                    className={buttonVariants({ variant: 'outline' })}
                  >
                    浏览题库
                  </Link>
                )}
              </>
            }
          >
            {null}
          </RequestState>
        )}
        {items && items.length > 0 && (
          <HistoryRows
            items={items}
            personal={!editor}
            lastViewed={lastViewed}
            languageName={languageName}
            onOpen={open}
          />
        )}
      </div>
      {pagination && pagination.totalPages > 1 && (
        <nav
          aria-label="提交记录分页"
          className="border-separator flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs"
        >
          <Button
            size="sm"
            variant="outline"
            isDisabled={page <= 1}
            onPress={() => change({ historyPage: page - 1 })}
          >
            上一页
          </Button>
          <span
            className="text-muted tabular-nums"
            aria-label={'第 ' + page + ' 页，共 ' + pagination.totalPages + ' 页'}
          >
            {page} / {pagination.totalPages}
          </span>
          <Button
            size="sm"
            variant="outline"
            isDisabled={page >= pagination.totalPages}
            onPress={() => change({ historyPage: page + 1 })}
          >
            下一页
          </Button>
        </nav>
      )}
    </>
  );
}
