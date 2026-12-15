import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, FileText, RefreshCw, Server } from 'lucide-react';

import { RequestState } from '@/components/request-state';
import { Button } from '@/components/ui/button';
import { judgeNodeKeys, listJudgeNodes } from '@/features/admin-judging/api/judge-nodes-api';
import { listAdminProblems, problemKeys } from '@/features/problems/api/problems-api';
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
const panelHeading =
  'flex flex-wrap items-center justify-between gap-3 border-b py-3 [&_h2]:font-semibold [&_h2]:text-base';

const draftList = {
  ...defaultAdminProblemSearch,
  status: 'ACTIVE',
  visibility: 'PRIVATE',
} as const;

function DraftQueue() {
  const drafts = useQuery({
    queryKey: problemKeys.adminList(
      draftList.q,
      draftList.status,
      draftList.page,
      draftList.visibility,
    ),
    queryFn: ({ signal }) =>
      listAdminProblems(
        draftList.q,
        draftList.status,
        draftList.page,
        signal,
        draftList.visibility,
      ),
  });
  return (
    <section className="min-w-0" aria-label="继续出题">
      <div className={panelHeading}>
        <h2>继续出题</h2>
        <Link
          className={
            'text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
          }
          to="/admin/problems"
          search={draftList}
        >
          全部私有题{drafts.isSuccess && ` · ${drafts.data.pagination.totalElements}`}{' '}
          <ArrowRight aria-hidden="true" />
        </Link>
      </div>
      {drafts.isPending ? (
        <p
          className="text-muted-foreground [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6"
          role="status"
        >
          正在读取私有题…
        </p>
      ) : drafts.isError ? (
        <div
          className="text-muted-foreground [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6"
          role="alert"
        >
          暂时无法读取私有题{' '}
          <Button variant="outline" onClick={() => void drafts.refetch()}>
            重试
          </Button>
        </div>
      ) : drafts.data.items.length === 0 ? (
        <div className="text-muted-foreground [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6">
          <FileText aria-hidden="true" />
          <strong>还没有在用的私有题</strong>
          <p>新建题目或导入题包后，可以在这里继续编辑。</p>
        </div>
      ) : (
        <ul className="activity-list">
          {drafts.data.items.slice(0, 5).map((problem) => (
            <li key={problem.id}>
              <Link
                className="activity-item"
                to="/admin/problems/$problemId"
                params={{ problemId: problem.id }}
                search={{ list: draftList }}
              >
                <FileText aria-hidden="true" />
                <span>
                  <strong>{problem.title}</strong>
                  <small>
                    <span>{problem.slug}</span>{' '}
                    <time dateTime={problem.updatedAt}>
                      {draftTimeFormat.format(new Date(problem.updatedAt))}
                    </time>
                  </small>
                </span>
              </Link>
              <Link
                className={
                  'text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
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
      <div className="flex flex-wrap items-center justify-between gap-3 py-3">
        <span className="text-muted-foreground mt-1 text-xs">按最近更新时间排列</span>
        <Link
          className={
            'text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
          }
          to="/admin/problems"
          search={defaultAdminProblemSearch}
        >
          所有题目 <ArrowRight aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

function NodeList({ items }: { items: readonly JudgeNode[] }) {
  const online = items.filter((item) => item.online);
  const offline = items.length - online.length;
  const languages = [...new Set(online.flatMap((item) => item.languages))].sort();
  return (
    <>
      <div className="node-summary">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <strong>
            {online.length} / {items.length} 在线
          </strong>
          <span
            role="status"
            className={
              offline
                ? 'text-amber-800 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }
          >
            {online.length === 0
              ? '当前没有在线节点'
              : offline
                ? `${offline} 个节点离线`
                : '全部节点在线'}
          </span>
        </div>
        {languages.length ? (
          <ul aria-label="在线语言">
            {languages.map((language) => (
              <li key={language}>{language}</li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground mt-1 text-xs">暂无在线节点声明支持的语言</p>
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
                      node.online
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-800 dark:text-amber-400'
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
    <section className="service-line min-w-0" aria-label="判题服务">
      <div className={panelHeading}>
        <h2>判题节点</h2>
        <Button
          variant="outline"
          onClick={() => void nodes.refetch()}
          loading={nodes.isFetching}
          loadingLabel="正在刷新…"
        >
          <RefreshCw aria-hidden="true" />
          刷新状态
        </Button>
      </div>
      {nodes.isPending ? (
        <p
          className="text-muted-foreground [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6"
          role="status"
        >
          正在检查判题节点…
        </p>
      ) : nodes.isError ? (
        <RequestState variant="error" size="panel" title="暂时无法读取判题节点" live="polite">
          {apiErrorMessage(nodes.error, '请刷新后重试。')}
        </RequestState>
      ) : nodes.data.length === 0 ? (
        <div className="text-muted-foreground [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6">
          <Server aria-hidden="true" />
          <strong>还没有登记的判题节点</strong>
          <p>启动节点并等待注册后，刷新状态查看可用语言。</p>
        </div>
      ) : (
        <NodeList items={nodes.data} />
      )}
      {nodes.isSuccess && (
        <p className="text-muted-foreground mt-1 px-5 py-3 text-xs">
          更新于{' '}
          <time dateTime={new Date(nodes.dataUpdatedAt).toISOString()}>
            {updateFormat.format(nodes.dataUpdatedAt)}
          </time>{' '}
          · 每分钟自动刷新
        </p>
      )}
    </section>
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
      <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-8 sm:py-8">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">判题服务</h1>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              className={
                'text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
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
    <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">工作总览</h1>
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
