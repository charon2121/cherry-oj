import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, RefreshCw, Server } from 'lucide-react';

import { AsyncState } from '@/components/ui/async-state';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataList } from '@/components/ui/data-list';
import { ListPageTemplate } from '@/components/ui/page-templates';
import { Heading, Text } from '@/components/ui/typography';
import { judgeNodeKeys, listJudgeNodes } from '@/features/admin-judging/api/judge-nodes-api';
import type { AdminProblemSearch } from '@/features/problems/lib/admin-problem-search';
import type { JudgeNode } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

const heartbeatFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});
const updateFormat = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium' });

function JudgeNodeSnapshot({ nodes }: { nodes: readonly JudgeNode[] }) {
  const online = nodes.filter((node) => node.online);
  const offlineCount = nodes.length - online.length;
  const languages = [...new Set(online.flatMap((node) => node.languages))].sort();
  const status =
    online.length === 0
      ? '当前没有在线节点'
      : offlineCount > 0
        ? `${offlineCount} 个节点离线`
        : '全部节点在线';

  return (
    <Card className="border-border mb-8 p-0 shadow-none">
      <dl
        aria-label="判题节点概况"
        className="grid min-w-0 sm:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]"
      >
        <div className="grid min-w-0 content-start gap-3 p-5 sm:p-7">
          <dt className="text-fg-2 font-heading text-sm">在线节点</dt>
          <dd className="grid min-w-0 gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" role="status">
              <span className="text-foreground font-heading tracking-display text-4xl leading-tight tabular-nums">
                {online.length}
                <span className="text-fg-meta ml-1 text-xl">/ {nodes.length}</span>
              </span>
              <Badge dot variant={offlineCount > 0 ? 'warning' : 'success'}>
                {status}
              </Badge>
            </div>
            <progress
              aria-hidden="true"
              max={nodes.length}
              value={online.length}
              className="bg-surface-subtle rounded-badge [&::-moz-progress-bar]:bg-success [&::-webkit-progress-bar]:bg-surface-subtle [&::-webkit-progress-value]:bg-success block h-1.5 w-full appearance-none overflow-hidden border-0"
            />
          </dd>
        </div>
        <div className="border-border-soft bg-surface-subtle grid min-w-0 content-start gap-3 border-t p-5 sm:border-t-0 sm:border-l sm:p-7">
          <dt className="text-fg-2 font-heading text-sm">在线节点支持的语言</dt>
          <dd className="min-w-0">
            {languages.length > 0 ? (
              <ul className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="在线语言">
                {languages.map((language) => (
                  <li key={language} className="max-w-full min-w-0">
                    <Badge variant="outline" className="bg-panel font-mono break-all">
                      {language}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <Text size="sm" tone="meta">
                暂无在线节点声明支持的语言
              </Text>
            )}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

function AdminDashboardPage({
  returnProblemId,
  returnList,
}: {
  returnProblemId?: string | undefined;
  returnList?: AdminProblemSearch | undefined;
}) {
  const nodes = useQuery({
    queryKey: judgeNodeKeys.all,
    queryFn: ({ signal }) => listJudgeNodes(signal),
    refetchInterval: 60_000,
    staleTime: 0,
  });
  const items = nodes.data ?? [];
  const state = nodes.isPending ? (
    <AsyncState
      variant="loading"
      size="page"
      title="正在检查判题节点…"
      progressLabel="正在检查判题节点…"
    >
      {null}
    </AsyncState>
  ) : nodes.isError ? (
    <AsyncState variant="error" size="page" title="暂时无法读取判题节点" live="polite">
      {apiErrorMessage(nodes.error, '请刷新后重试。')}
    </AsyncState>
  ) : items.length === 0 ? (
    <AsyncState variant="empty" size="page" title="还没有登记的判题节点">
      启动节点并等待注册后，刷新状态查看可用语言。
    </AsyncState>
  ) : undefined;

  return (
    <ListPageTemplate
      title="判题总览"
      titleVisible
      width="column"
      className="[&_h1]:font-heading [&_h1]:tracking-display sm:py-10 [&_h1]:text-3xl sm:[&_h1]:text-4xl"
      titleAction={
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {returnProblemId ? (
            <Link
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
              to="/admin/problems/$problemId"
              params={{ problemId: returnProblemId }}
              search={{ panel: 'publish', list: returnList }}
            >
              <ArrowLeft aria-hidden="true" />
              返回题目检查
            </Link>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void nodes.refetch()}
            loading={nodes.isFetching}
            loadingLabel="正在刷新…"
          >
            <RefreshCw aria-hidden="true" />
            刷新状态
          </Button>
        </div>
      }
      toolbar={
        <>
          {nodes.isSuccess && items.length > 0 ? <JudgeNodeSnapshot nodes={items} /> : null}
          <div className="mb-3 flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
            <Heading size="lg">判题节点</Heading>
            {nodes.isSuccess ? (
              <Text as="span" size="xs" tone="meta" className="tabular-nums">
                更新于{' '}
                <time dateTime={new Date(nodes.dataUpdatedAt).toISOString()}>
                  {updateFormat.format(nodes.dataUpdatedAt)}
                </time>
              </Text>
            ) : null}
          </div>
        </>
      }
      state={state}
    >
      <DataList
        caption="判题节点"
        className="[&_ul]:divide-border-soft [&_li]:rounded-none [&_ul]:space-y-0 [&_ul]:divide-y"
        rows={items}
        rowKey={(node) => node.nodeId}
        renderRow={(node) => {
          const heartbeat = (className?: string) => (
            <Text as="span" size="xs" tone="meta" className={className}>
              <span>最近心跳</span>{' '}
              <time dateTime={node.lastSeenAt}>
                {heartbeatFormat.format(new Date(node.lastSeenAt))}
              </time>
            </Text>
          );
          return {
            leading: (
              <span className="border-border-soft bg-surface-subtle text-fg-muted rounded-item flex size-9 items-center justify-center border sm:size-10">
                <Server className="size-4" aria-hidden="true" />
              </span>
            ),
            title: (
              <span className="flex min-w-0 flex-col gap-1.5 py-1 whitespace-normal">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 font-mono wrap-anywhere">{node.nodeId}</span>
                  <Badge variant={node.online ? 'success' : 'neutral'} dot>
                    {node.online ? '在线' : '离线'}
                  </Badge>
                </span>
                <span className="text-fg-meta text-xs wrap-anywhere">
                  支持语言 {node.languages.length > 0 ? node.languages.join('、') : '未声明'}
                </span>
                {heartbeat('tabular-nums md:hidden')}
              </span>
            ),
            trailing: heartbeat('grid justify-items-end gap-0.5 tabular-nums'),
          };
        }}
      />
    </ListPageTemplate>
  );
}

export { AdminDashboardPage };
