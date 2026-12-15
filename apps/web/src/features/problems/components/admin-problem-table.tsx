import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { Archive, Globe, LockKeyhole } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { rowTarget } from '@/components/problem-results';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { AdminProblemSummary } from '@/generated/api';
import { cn } from '@/lib/utils';

import { getPublishCheck, problemKeys } from '../api/problems-api';
import { adminProblemRowAnchor, type AdminProblemSearch } from '../lib/admin-problem-search';
import { DifficultyIcon, difficultyLabel } from './difficulty-icon';
import { ProblemPackageExportLink } from './problem-package-export-link';
import { problemResultKeyboardProps } from './problem-result-keyboard';

const checkTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });

// 公开检查涉及判题节点和标定查询。只按管理员选中的题目检查，避免列表加载时逐题扇出。
function ProblemProgress({ problem }: { problem: AdminProblemSummary }) {
  const check = useQuery({
    queryKey: [...problemKeys.publishCheck(problem.id), 'list', problem.updatedAt],
    queryFn: ({ signal }) => getPublishCheck(problem.id, signal),
    enabled: false,
    retry: false,
  });
  const missing = check.data?.checks.filter((item) => !item.passed);
  const labels = {
    DEPLOYMENT: '检查部署',
    CONTENT: '补全题面',
    SAMPLES: '补全样例',
    LANGUAGE: '检查语言',
    TEST_DATA: '准备数据',
    CALIBRATION: '待标定',
    ONLINE_JUDGE_NODE: '检查节点',
  };
  const progress = check.isFetching
    ? '检查中…'
    : check.isError
      ? '检查失败，重试'
      : !check.data
        ? '检查进度'
        : check.data.ready
          ? problem.visibility === 'PUBLIC'
            ? '可作答'
            : '可以公开'
          : missing?.map((item) => labels[item.code]).join(' · ') || '查看公开检查';
  return (
    <Button
      variant="ghost"
      className="text-primary relative z-10 -ml-2 h-auto min-h-7 max-w-full px-2 text-left text-xs whitespace-normal"
      aria-label={`${progress} · ${problem.title}`}
      title="按公开检查结果显示进度，点击重新检查"
      disabled={check.isFetching}
      onClick={() => void check.refetch()}
    >
      <span role="status">
        {progress}
        {check.isSuccess && !check.isFetching && (
          <span className="text-muted-foreground block tabular-nums">
            检查于 {checkTime.format(check.dataUpdatedAt)}
          </span>
        )}
      </span>
    </Button>
  );
}

type AdminProblemTableProps = {
  items: readonly AdminProblemSummary[];
  busy: boolean;
  detailSearch: { list?: AdminProblemSearch };
};

export function AdminProblemTable({ items, busy, detailSearch }: AdminProblemTableProps) {
  const anchor = useLocation({ select: (location) => location.hash });
  const returnRow = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const link = returnRow.current;
    if (!link) return;
    link.focus({ preventScroll: true });
    link.scrollIntoView({ block: 'nearest' });
  }, [anchor]);
  return (
    <section aria-label="题目" aria-busy={busy} className="border-border @container border-t">
      <Table
        aria-label="题目"
        className="[&_th]:text-foreground/75 [&_thead]:bg-muted [&_tbody_tr:hover]:bg-accent [&_tbody_tr:hover_.text-muted-foreground]:text-foreground/75 w-full table-fixed text-left [&_tbody_tr]:border-b [&_td]:whitespace-normal [&_th]:py-2.5 [&_th]:text-xs [&_th]:font-medium"
      >
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className="pl-3 sm:pl-5">
              题目
            </TableHead>
            <TableHead scope="col" className="hidden w-20 px-2 @2xl:table-cell @4xl:w-1/9">
              可见性
            </TableHead>
            <TableHead scope="col" className="hidden w-20 px-2 @2xl:table-cell @4xl:w-1/10">
              难度
            </TableHead>
            <TableHead scope="col" className="hidden w-28 px-2 @2xl:table-cell @4xl:w-1/7">
              出题进度
            </TableHead>
            <TableHead scope="col" className="hidden w-1/9 px-2 @4xl:table-cell">
              最近更新
            </TableHead>
            <TableHead scope="col" className="w-20 pr-3 text-right sm:pr-5 @2xl:w-44">
              <span className="sr-only">操作</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((problem) => {
            const isPublic = problem.visibility === 'PUBLIC';
            const VisibilityIcon = isPublic ? Globe : LockKeyhole;
            const visibility = (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <VisibilityIcon aria-hidden="true" className="size-3.5" />
                {isPublic ? '已公开' : '私有'}
              </span>
            );
            const difficulty = (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span aria-hidden="true">
                  <DifficultyIcon difficulty={problem.difficulty} />
                </span>
                {difficultyLabel(problem.difficulty)}
              </span>
            );
            const testData = (
              <span className="flex min-w-0 flex-col items-start">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 rounded-full',
                      problem.hasTestData ? 'bg-muted-foreground' : 'bg-amber-500',
                    )}
                  />
                  {problem.hasTestData ? '有测试数据' : '没有测试数据'}
                </span>
                {problem.status === 'ACTIVE' && problem.hasTestData && (
                  <ProblemProgress problem={problem} />
                )}
              </span>
            );
            const date = new Date(problem.updatedAt);
            const dateLabel = `更新于 ${fullDate.format(date)}`;
            const updatedAt = (
              <time
                dateTime={problem.updatedAt}
                title={dateLabel}
                aria-label={dateLabel}
                className="tabular-nums"
              >
                {shortDate.format(date)}
              </time>
            );

            return (
              <TableRow
                key={problem.id}
                className="group/row text-muted-foreground hover:text-foreground/75 relative text-xs"
              >
                <TableCell className="py-3 pr-2 pl-3 sm:pl-5">
                  <div className="flex min-w-0 flex-col items-start gap-1">
                    <Link
                      {...problemResultKeyboardProps}
                      id={adminProblemRowAnchor(problem.id)}
                      ref={anchor === adminProblemRowAnchor(problem.id) ? returnRow : undefined}
                      to="/admin/problems/$problemId"
                      params={{ problemId: problem.id }}
                      search={detailSearch}
                      title={problem.title}
                      className={cn(rowTarget, 'text-sm leading-snug font-semibold wrap-anywhere')}
                    >
                      <span className="line-clamp-2">{problem.title}</span>
                    </Link>
                    <div className="text-muted-foreground flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="max-w-full truncate font-mono" title={problem.slug}>
                        {problem.slug}
                      </span>
                      {problem.status === 'ARCHIVED' && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap">
                          <Archive aria-hidden="true" className="size-3" />
                          已归档
                        </span>
                      )}
                      <span className="whitespace-nowrap @4xl:hidden">更新于 {updatedAt}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 @2xl:hidden">
                      {visibility}
                      {difficulty}
                      {testData}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden px-2 @2xl:table-cell">{visibility}</TableCell>
                <TableCell className="hidden px-2 @2xl:table-cell">{difficulty}</TableCell>
                <TableCell className="hidden px-2 @2xl:table-cell">{testData}</TableCell>
                <TableCell className="text-muted-foreground hidden px-2 @4xl:table-cell">
                  {updatedAt}
                </TableCell>
                <TableCell className="pr-1 pl-0 text-right sm:pr-3">
                  <span className="relative z-10 inline-flex flex-wrap items-center justify-end gap-1 whitespace-nowrap group-focus-within/row:opacity-100! group-hover/row:opacity-100! [@media(hover:hover)_and_(pointer:fine)]:opacity-0">
                    <ProblemPackageExportLink
                      problemId={problem.id}
                      title={problem.title}
                      compact
                    />
                    {problem.status === 'ACTIVE' && (
                      <Link
                        className={
                          'text-primary inline-flex items-center gap-1 px-2 py-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
                        }
                        to="/admin/problems/$problemId"
                        params={{ problemId: problem.id }}
                        search={{
                          ...detailSearch,
                          panel: problem.hasTestData ? 'publish' : 'test-data',
                        }}
                        aria-label={`${problem.hasTestData ? '公开检查' : '准备数据'} · ${problem.title}`}
                      >
                        {problem.hasTestData ? '公开检查' : '准备数据'}
                      </Link>
                    )}
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
