import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, RotateCcw, TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DataList,
  type DataListItem,
  dataListRowLinkClasses,
  DataListStatusDot,
} from '@/components/ui/data-list';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Heading, Text } from '@/components/ui/typography';
import { judgeNodeKeys, listJudgeNodes } from '@/features/admin-judging/api/judge-nodes-api';
import { adminUserKeys, listUsers } from '@/features/admin-users/api/admin-users-api';
import { listAdminProblems, problemKeys } from '@/features/problems/api/problems-api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

type TodoRow = Readonly<{
  id: string;
  title: string;
  detail: string;
  status: 'done' | 'partial' | 'none';
  statusLabel: string;
  compactStatusLabel?: string;
  link: 'problem' | 'users' | 'none';
}>;

const lastSeenFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function renderTodoRow(row: TodoRow): DataListItem {
  let title: ReactNode = row.title;
  if (row.link === 'problem') {
    title = (
      <Link
        to="/admin/problems/$problemId"
        params={{ problemId: row.id }}
        className={cn(dataListRowLinkClasses, 'font-heading')}
      >
        {row.title}
      </Link>
    );
  } else if (row.link === 'users') {
    title = (
      <Link
        to="/admin/users"
        search={{ page: 1 }}
        className={cn(dataListRowLinkClasses, 'font-heading')}
      >
        {row.title}
      </Link>
    );
  }

  const badgeVariant =
    row.status === 'done' ? 'success' : row.status === 'partial' ? 'warning' : 'neutral';

  return {
    leading: <DataListStatusDot status={row.status} label={row.statusLabel} />,
    title: (
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="wrap-anywhere whitespace-normal">{title}</span>
        <span
          className="text-fg-meta hidden truncate font-mono text-xs sm:inline"
          title={row.detail}
        >
          {row.detail}
        </span>
      </span>
    ),
    trailing:
      row.link === 'users' ? undefined : (
        <Badge dot variant={badgeVariant} aria-hidden="true">
          {row.statusLabel}
        </Badge>
      ),
    meta:
      row.link === 'users' ? undefined : (
        <span aria-hidden="true">{row.compactStatusLabel ?? row.statusLabel}</span>
      ),
  };
}

type DashboardSectionProps = Readonly<{
  action?: ReactNode;
  label: string;
  rows: readonly TodoRow[];
  query: Pick<
    UseQueryResult,
    'data' | 'error' | 'isError' | 'isFetching' | 'isPending' | 'refetch'
  >;
  count: string;
  emptyLabel?: string;
}>;

function DashboardSection({
  action,
  count,
  emptyLabel,
  label,
  query,
  rows,
}: DashboardSectionProps) {
  const hasData = query.data !== undefined;
  const loadingLabel = `正在加载${label}…`;
  const feedback = query.isPending ? (
    <AsyncState variant="loading" size="inline" title={loadingLabel} progressLabel={loadingLabel}>
      {null}
    </AsyncState>
  ) : query.isError ? (
    <AsyncState
      variant="error"
      size="inline"
      title={`${label}加载失败`}
      live="polite"
      retrying={query.isFetching}
      action={
        <Button
          variant="secondary"
          size="sm"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RotateCcw aria-hidden="true" />
          重试{label}
        </Button>
      }
    >
      {apiErrorMessage(query.error, '请稍后重试。')}
    </AsyncState>
  ) : rows.length === 0 && emptyLabel ? (
    <Text size="sm" tone="meta" className="px-3 py-2">
      {emptyLabel}
    </Text>
  ) : null;

  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-2">
      {rows.length > 0 && feedback ? <div>{feedback}</div> : null}
      <DataList
        caption={`${label}列表`}
        align="spread"
        groups={[
          {
            key: label,
            label,
            count: hasData ? (query.isError ? `上次 · ${count}` : count) : undefined,
            action,
            rows,
          },
        ]}
        rowKey={(row) => row.id}
        rowInteractive
        renderRow={renderTodoRow}
      />
      {rows.length === 0 && feedback ? <div>{feedback}</div> : null}
    </section>
  );
}

function JudgeNodesCard({
  nodes,
  onlineNodes,
  query,
}: {
  nodes: readonly TodoRow[];
  onlineNodes: number;
  query: Pick<
    UseQueryResult,
    'data' | 'error' | 'isError' | 'isFetching' | 'isPending' | 'refetch'
  >;
}) {
  const hasData = query.data !== undefined;
  const countText = `${onlineNodes} / ${nodes.length} 在线`;

  return (
    <section
      aria-label="判题节点"
      className="border-border bg-panel shadow-subtle rounded-card flex min-w-0 flex-col gap-3 border p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-foreground font-heading text-sm">判题节点</span>
        {hasData ? (
          <Badge dot variant={onlineNodes > 0 ? 'success' : 'warning'}>
            {query.isError ? `上次 · ${countText}` : countText}
          </Badge>
        ) : null}
      </div>

      {query.isPending ? (
        <AsyncState
          variant="loading"
          size="inline"
          title="正在加载判题节点…"
          progressLabel="正在加载判题节点…"
        >
          {null}
        </AsyncState>
      ) : query.isError ? (
        <AsyncState
          variant="error"
          size="inline"
          title="判题节点加载失败"
          live="polite"
          retrying={query.isFetching}
          action={
            <Button
              variant="secondary"
              size="sm"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RotateCcw aria-hidden="true" />
              重试判题节点
            </Button>
          }
        >
          {apiErrorMessage(query.error, '请稍后重试。')}
        </AsyncState>
      ) : null}

      {hasData && onlineNodes === 0 ? (
        <div
          className="bg-warning-soft rounded-item flex items-start gap-2 px-3 py-2.5"
          role="status"
        >
          <TriangleAlert className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <Text size="sm" className="text-warning">
            没有在线判题节点
          </Text>
        </div>
      ) : null}

      {nodes.length > 0 ? (
        <ul aria-label="判题节点列表" className="min-w-0 space-y-1">
          {nodes.map((node) => {
            const online = node.status === 'done';
            return (
              <li
                key={node.id}
                className="hover:bg-surface-hover duration-fast rounded-item flex min-w-0 items-stretch gap-3 px-2.5 py-2 transition-colors motion-reduce:transition-none"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'w-0.5 shrink-0 rounded-full',
                    online ? 'bg-success' : 'bg-border-strong',
                  )}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-foreground font-heading truncate text-sm">
                      {node.title}
                    </span>
                    <span
                      className={cn('shrink-0 text-xs', online ? 'text-success' : 'text-fg-meta')}
                    >
                      {node.compactStatusLabel ?? node.statusLabel}
                    </span>
                  </div>
                  <div className="text-fg-meta truncate font-mono text-xs">{node.detail}</div>
                  {!online ? <div className="text-fg-meta text-xs">{node.statusLabel}</div> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function AdminDashboardPage() {
  const [focusMode, setFocusMode] = useState<'all' | 'urgent'>('all');
  const problems = useQuery({
    queryKey: problemKeys.adminList('', 'ACTIVE', 1),
    queryFn: ({ signal }) => listAdminProblems('', 'ACTIVE', 1, signal),
  });
  const users = useQuery({
    queryKey: adminUserKeys.list(1, 20),
    queryFn: ({ signal }) => listUsers(1, 20, signal),
  });
  const judgeNodes = useQuery({
    queryKey: judgeNodeKeys.all,
    queryFn: ({ signal }) => listJudgeNodes(signal),
    refetchInterval: 30_000,
  });

  const allDrafts: TodoRow[] = (problems.data?.items ?? [])
    .filter((problem) => problem.visibility === 'PRIVATE')
    .map((problem) => ({
      id: problem.id,
      title: problem.title,
      detail: problem.slug,
      status: problem.hasTestData ? 'partial' : 'none',
      statusLabel: problem.hasTestData ? '测试数据已上传' : '还没有测试数据',
      link: 'problem',
    }));
  const drafts =
    focusMode === 'urgent' ? allDrafts.filter((draft) => draft.status === 'none') : allDrafts;

  const pendingUsers: TodoRow[] = (users.data?.items ?? [])
    .filter((user) => user.status === 'ACTIVE' && user.passwordChangeRequired)
    .map((user) => ({
      id: user.id,
      title: user.username,
      detail: user.role === 'ADMIN' ? '管理员' : '用户',
      status: 'none',
      statusLabel: '还没有完成首次登录改密',
      link: 'users',
    }));

  const nodes: TodoRow[] = (judgeNodes.data ?? []).map((node) => ({
    id: node.nodeId,
    title: node.nodeId,
    detail: node.languages.join(' / '),
    status: node.online ? 'done' : 'none',
    statusLabel: node.online
      ? '在线'
      : `离线 · 最近心跳 ${lastSeenFormat.format(new Date(node.lastSeenAt))}`,
    compactStatusLabel: node.online ? '在线' : '离线',
    link: 'none',
  }));
  const onlineNodes = nodes.filter((node) => node.status === 'done').length;
  const problemsArePaginated = (problems.data?.pagination.totalPages ?? 0) > 1;
  const usersArePaginated = (users.data?.pagination.totalPages ?? 0) > 1;

  return (
    <div className="px-gutter-phone sm:px-gutter-tablet lg:px-gutter-desktop mx-auto max-w-[74rem] min-w-0 py-6 sm:py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <Heading level={1} size="2xl">
          总览
        </Heading>
        <Tabs
          value={focusMode}
          onValueChange={(value) => setFocusMode(value === 'urgent' ? 'urgent' : 'all')}
        >
          <TabsList aria-label="切换待办视图">
            <TabsTrigger value="all">全部待办</TabsTrigger>
            <TabsTrigger value="urgent">缺测试数据</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="min-w-0 space-y-6">
          <DashboardSection
            label="私有题目"
            query={problems}
            rows={drafts}
            count={`${problemsArePaginated ? '本页 ' : ''}${drafts.length} 道`}
            emptyLabel={
              focusMode === 'urgent'
                ? '本页没有缺少测试数据的私有题目'
                : problemsArePaginated
                  ? '本页没有私有题目'
                  : '没有私有题目'
            }
            action={
              <Link
                to="/admin/problems"
                search={{ page: 1, q: '', status: 'ALL' }}
                className="text-fg-meta hover:text-foreground inline-flex items-center gap-1 text-xs no-underline transition-colors"
              >
                全部
                <ArrowUpRight aria-hidden="true" className="size-3" />
              </Link>
            }
          />

          <DashboardSection
            label="待首次改密的账号"
            query={users}
            rows={pendingUsers}
            count={`${usersArePaginated ? '本页 ' : ''}${pendingUsers.length} 个`}
            emptyLabel={usersArePaginated ? '本页没有待首次改密的账号' : '没有待首次改密的账号'}
            action={
              <Link
                to="/admin/users"
                search={{ page: 1 }}
                className="text-fg-meta hover:text-foreground inline-flex items-center gap-1 text-xs no-underline transition-colors"
              >
                全部
                <ArrowUpRight aria-hidden="true" className="size-3" />
              </Link>
            }
          />
        </div>

        <div className="order-first min-w-0 lg:sticky lg:top-6 lg:order-last">
          <JudgeNodesCard nodes={nodes} onlineNodes={onlineNodes} query={judgeNodes} />
        </div>
      </div>
    </div>
  );
}

export { AdminDashboardPage };
