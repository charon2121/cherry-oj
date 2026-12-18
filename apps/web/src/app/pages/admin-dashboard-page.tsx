import { Button, Card, Skeleton, Spinner, Typography, typographyVariants } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, FileText, RefreshCw, Server } from 'lucide-react';

import { RequestState } from '@/components/request-state';
import { judgeNodeKeys, listJudgeNodes } from '@/features/admin-judging/api/judge-nodes-api';
import { JudgeNodeList } from '@/features/admin-judging/components/judge-node-list';
import { adminProblemListQuery } from '@/features/problems/api/problems-api';
import { ProblemEntryActions } from '@/features/problems/components/problem-entry-actions';
import {
  type AdminProblemSearch,
  defaultAdminProblemSearch,
} from '@/features/problems/lib/admin-problem-search';
import { apiErrorMessage } from '@/lib/api/api-error-message';

const draftTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const updateFormat = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium' });
const panelHeading =
  'border-separator min-h-14 flex-row flex-wrap items-center justify-between gap-2 border-b py-3';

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
      className="min-w-0 gap-0 self-start px-4 pt-0 pb-0 sm:px-5"
      aria-label="继续出题"
    >
      <Card.Header className={panelHeading}>
        <h2 className={typographyVariants({ type: 'h6' }).base({ class: 'wrap-anywhere' })}>
          继续出题
        </h2>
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
        <ul className="divide-separator min-w-0 divide-y">
          {drafts.data.items.slice(0, 5).map((problem) => (
            <li key={problem.id} className="flex min-w-0 items-center gap-3">
              <Link
                className="group @container flex min-w-0 flex-1 items-center py-3.5 text-sm"
                to="/admin/problems/$problemId"
                params={{ problemId: problem.id }}
                search={{ list: draftList }}
              >
                <span className="grid w-full min-w-0 grid-cols-1 gap-x-3 gap-y-1 @sm:grid-cols-[minmax(0,1fr)_auto] @sm:pr-3">
                  <strong className="group-hover:text-accent-soft-foreground line-clamp-2 font-semibold wrap-anywhere underline-offset-4 group-hover:underline group-focus-visible:underline">
                    {problem.title}
                  </strong>
                  <span
                    className="text-muted hidden truncate font-mono text-xs @sm:row-start-2 @sm:block"
                    title={problem.slug}
                  >
                    {problem.slug}
                  </span>
                  <time
                    className="text-muted text-xs tabular-nums @sm:col-start-2 @sm:row-span-2 @sm:row-start-1 @sm:self-center"
                    dateTime={problem.updatedAt}
                  >
                    {draftTimeFormat.format(new Date(problem.updatedAt))}
                  </time>
                </span>
              </Link>
              <Link
                className="text-accent-soft-foreground inline-flex shrink-0 items-center gap-1 py-2 text-sm font-medium underline-offset-4 hover:underline [&_svg]:size-4"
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

function JudgeNodes({ selected = '' }: { selected?: string | undefined }) {
  const navigate = useNavigate();
  const nodes = useQuery({
    queryKey: judgeNodeKeys.all,
    queryFn: ({ signal }) => listJudgeNodes(signal),
    refetchInterval: 60000,
    staleTime: 0,
  });
  return (
    <Card
      render={(props) => <section {...props} />}
      className="min-w-0 gap-0 self-start px-4 pt-0 pb-0 sm:px-5"
      aria-label="判题服务"
    >
      <Card.Header className={panelHeading}>
        <h2 className={typographyVariants({ type: 'h6' }).base({ class: 'wrap-anywhere' })}>
          判题节点
        </h2>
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
        <JudgeNodeList
          items={nodes.data}
          selected={selected}
          onSelect={(nodeLanguage) =>
            void navigate({
              to: '/admin',
              replace: true,
              resetScroll: false,
              search: (previous) => ({ ...previous, nodeLanguage: nodeLanguage || undefined }),
            })
          }
        />
      )}
      {nodes.isSuccess && (
        <Typography
          type="body-xs"
          color="muted"
          className="border-separator border-t py-3 tabular-nums"
        >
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
  nodeLanguage,
}: {
  nodeLanguage?: string | undefined;
  returnProblemId?: string | undefined;
  returnList?: AdminProblemSearch | undefined;
}) {
  if (returnProblemId)
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 py-6 sm:py-8">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className={typographyVariants({ type: 'h3' }).base({ class: 'wrap-anywhere' })}>
              判题服务
            </h1>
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
          <JudgeNodes selected={nodeLanguage} />
        </div>
      </div>
    );
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 py-6 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className={typographyVariants({ type: 'h3' }).base({ class: 'wrap-anywhere' })}>
            工作总览
          </h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ProblemEntryActions />
        </div>
      </header>
      <div className="min-w-0">
        <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(20rem,1fr)]">
          <DraftQueue />
          <JudgeNodes selected={nodeLanguage} />
        </div>
      </div>
    </div>
  );
}
