import { Button, Card, Chip, Skeleton, Spinner, Typography } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowLeft,
  ArrowRight,
  Files,
  FileText,
  ListChecks,
  RefreshCw,
  Server,
} from 'lucide-react';

import { RequestState } from '@/components/request-state';
import { judgeNodeKeys, listJudgeNodes } from '@/features/admin-judging/api/judge-nodes-api';
import { adminProblemListQuery } from '@/features/problems/api/problems-api';
import { ProblemEntryActions } from '@/features/problems/components/problem-entry-actions';
import {
  type AdminProblemSearch,
  defaultAdminProblemSearch,
} from '@/features/problems/lib/admin-problem-search';
import type { JudgeNode } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

const heartbeatFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});
const draftTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const updateFormat = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium' });
const panelHeading = 'flex-row flex-wrap items-center justify-between gap-3 border-b py-3';

const draftList = {
  ...defaultAdminProblemSearch,
  status: 'ACTIVE',
  visibility: 'PRIVATE',
} as const;

function DraftQueue() {
  const drafts = useQuery(adminProblemListQuery(draftList));
  return (
    <Card
      render={(props) => <section {...props} />}
      className="min-w-0 gap-0 self-start pt-1 pb-0 sm:px-6 sm:pt-2"
      aria-label="继续出题"
    >
      <Card.Header className={panelHeading}>
        <Typography type="h6" render={({ children, ...props }) => <h2 {...props}>{children}</h2>}>
          继续出题
        </Typography>
        <Link
          className={
            'text-foreground inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline [&_svg]:size-4'
          }
          to="/admin/problems"
          search={draftList}
        >
          全部私有题{drafts.isSuccess && ` · ${drafts.data.pagination.totalElements}`}{' '}
          <ArrowRight aria-hidden="true" />
        </Link>
      </Card.Header>
      {drafts.isPending ? (
        <div role="status" className="divide-separator divide-y">
          <span className="sr-only">正在读取私有题…</span>
          {Array.from({ length: 4 }, (_, index) => (
            <div aria-hidden key={index} className="flex items-center gap-3 py-5">
              <Skeleton className="size-10 rounded-xl" />
              <Skeleton className="h-5 w-2/5 rounded-lg" />
              <Skeleton className="ml-auto h-6 w-16 rounded-lg" />
            </div>
          ))}
        </div>
      ) : drafts.isError ? (
        <div
          className="text-muted [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6"
          role="alert"
        >
          暂时无法读取私有题{' '}
          <Button variant="outline" onPress={() => void drafts.refetch()}>
            重试
          </Button>
        </div>
      ) : drafts.data.items.length === 0 ? (
        <div className="text-muted [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6">
          <FileText aria-hidden="true" />
          <strong>还没有在用的私有题</strong>
        </div>
      ) : (
        <ul className="activity-list">
          {drafts.data.items.slice(0, 5).map((problem) => (
            <li key={problem.id}>
              <Link
                className="activity-item group min-w-0 flex-1 items-center! py-1"
                to="/admin/problems/$problemId"
                params={{ problemId: problem.id }}
                search={{ list: draftList }}
              >
                <span className="bg-accent-soft text-accent-soft-foreground group-hover:bg-accent-soft-hover hidden size-10 shrink-0 place-items-center rounded-xl transition-colors sm:grid">
                  {problem.hasTestData ? (
                    <ListChecks className="size-5" aria-hidden="true" />
                  ) : (
                    <Files className="size-5" aria-hidden="true" />
                  )}
                </span>
                <span className="min-w-0">
                  <strong className="group-hover:underline">{problem.title}</strong>
                  <small>
                    <span className="mr-3 hidden font-mono sm:inline">{problem.slug}</span>
                    <time dateTime={problem.updatedAt}>
                      {draftTimeFormat.format(new Date(problem.updatedAt))}
                    </time>
                  </small>
                </span>
              </Link>
              <Link
                className={
                  'text-foreground inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline [&_svg]:size-4'
                }
                aria-label={`${problem.hasTestData ? '公开检查' : '准备数据'} · ${problem.title}`}
                to="/admin/problems/$problemId"
                params={{ problemId: problem.id }}
                search={{ list: draftList, panel: problem.hasTestData ? 'publish' : 'test-data' }}
              >
                {problem.hasTestData ? '公开检查' : '准备数据'}
                <ArrowRight aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function NodeList({ items }: { items: readonly JudgeNode[] }) {
  const online = items.filter((item) => item.online);
  const offline = items.length - online.length;
  const languages = [...new Set(online.flatMap((item) => item.languages))].sort();
  return (
    <>
      <div className="py-4 text-sm">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <strong>
            {online.length} / {items.length} 在线
          </strong>
          <span
            role="status"
            className={offline ? 'text-warning-soft-foreground' : 'text-success-soft-foreground'}
          >
            {online.length === 0
              ? '当前没有在线节点'
              : offline
                ? `${offline} 个节点离线`
                : '全部节点在线'}
          </span>
        </div>
        {languages.length ? (
          <ul aria-label="在线语言" className="mt-3 flex flex-wrap gap-2">
            {languages.map((language) => (
              <li key={language}>
                <Chip className="font-mono wrap-anywhere" variant="soft">
                  {language}
                </Chip>
              </li>
            ))}
          </ul>
        ) : (
          online.length > 0 && (
            <Typography type="body-sm" color="muted" className="mt-1">
              在线节点尚未声明支持的语言
            </Typography>
          )
        )}
      </div>
      <ul className="activity-list">
        {items.map((node) => (
          <li key={node.nodeId}>
            <div className="activity-item">
              <Server aria-hidden="true" />
              <span>
                <strong>
                  {node.nodeId}{' '}
                  <span
                    className={
                      node.online ? 'text-success-soft-foreground' : 'text-warning-soft-foreground'
                    }
                  >
                    {node.online ? '在线' : '离线'}
                  </span>
                </strong>
                <small>支持语言 {[...new Set(node.languages)].join('、') || '未声明'}</small>
                <small>
                  最近心跳{' '}
                  <time dateTime={node.lastSeenAt}>
                    {heartbeatFormat.format(new Date(node.lastSeenAt))}
                  </time>
                </small>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function JudgeNodes() {
  const nodes = useQuery({
    queryKey: judgeNodeKeys.all,
    queryFn: ({ signal }) => listJudgeNodes(signal),
    refetchInterval: 60000,
    staleTime: 0,
  });
  return (
    <Card
      render={(props) => <section {...props} />}
      className="min-w-0 gap-0 self-start pt-1 pb-0 sm:px-6 sm:pt-2"
      aria-label="判题服务"
    >
      <Card.Header className={panelHeading}>
        <Typography type="h6" render={({ children, ...props }) => <h2 {...props}>{children}</h2>}>
          判题节点
        </Typography>
        <Button
          size="sm"
          variant="outline"
          onPress={() => void nodes.refetch()}
          isPending={nodes.isFetching}
        >
          {nodes.isFetching ? (
            <Spinner color="current" size="sm" aria-hidden />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          {nodes.isFetching ? '正在刷新…' : '刷新状态'}
        </Button>
      </Card.Header>
      {nodes.isPending ? (
        <div role="status" className="grid gap-4 py-4">
          <span className="sr-only">正在检查判题节点…</span>
          <Skeleton className="h-6 w-2/3 rounded-lg" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      ) : nodes.isError ? (
        <RequestState variant="error" size="panel" title="暂时无法读取判题节点" live="polite">
          {apiErrorMessage(nodes.error, '请刷新后重试。')}
        </RequestState>
      ) : nodes.data.length === 0 ? (
        <div className="text-muted [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6">
          <Server aria-hidden="true" />
          <strong>还没有登记的判题节点</strong>
          <Typography type="body-sm" color="muted" align="center">
            启动节点并等待注册后，刷新状态查看可用语言。
          </Typography>
        </div>
      ) : (
        <NodeList items={nodes.data} />
      )}
      {nodes.isSuccess && (
        <Typography type="body-xs" color="muted" className="mt-1 py-3 tabular-nums">
          更新于{' '}
          <time dateTime={new Date(nodes.dataUpdatedAt).toISOString()}>
            {updateFormat.format(nodes.dataUpdatedAt)}
          </time>{' '}
          · 每分钟自动刷新
        </Typography>
      )}
    </Card>
  );
}

export function AdminDashboardPage({
  returnProblemId,
  returnList,
}: {
  returnProblemId?: string | undefined;
  returnList?: AdminProblemSearch | undefined;
}) {
  if (returnProblemId)
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 py-6 sm:py-8">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Typography
              type="h3"
              className="wrap-anywhere"
              render={({ children, ...props }) => <h1 {...props}>{children}</h1>}
            >
              判题服务
            </Typography>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              className={
                'text-foreground inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline [&_svg]:size-4'
              }
              to="/admin/problems/$problemId"
              params={{ problemId: returnProblemId }}
              search={{ panel: 'publish', list: returnList }}
            >
              <ArrowLeft aria-hidden="true" />
              返回题目检查
            </Link>
          </div>
        </header>
        <div className="min-w-0">
          <JudgeNodes />
        </div>
      </div>
    );
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 py-6 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Typography
            type="h3"
            className="wrap-anywhere"
            render={({ children, ...props }) => <h1 {...props}>{children}</h1>}
          >
            工作总览
          </Typography>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ProblemEntryActions />
        </div>
      </header>
      <div className="min-w-0">
        <div className="overview">
          <DraftQueue />
          <JudgeNodes />
        </div>
      </div>
    </div>
  );
}
