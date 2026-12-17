import { Button, buttonVariants, Chip, cn, Spinner, Table, tableVariants } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { Archive, FolderCheck, FolderOpen, Globe, LockKeyhole } from 'lucide-react';
import { memo } from 'react';

import { rowTarget } from '@/components/problem-results';
import type { AdminProblemSummary } from '@/generated/api';

import { getPublishCheck, problemKeys } from '../api/problems-api';
import { adminProblemRowAnchor, type AdminProblemSearch } from '../lib/admin-problem-search';
import { DifficultyIcon, difficultyLabel } from './difficulty-icon';
import { ProblemPackageExportLink } from './problem-package-export-link';
import { problemResultKeyboardProps } from './problem-result-keyboard';

// 表内每行都有独立链接和操作，使用 HeroUI 的表格样式与原生表格，保留逐项 Tab 及题目间快捷键。
const table = tableVariants();
const checkTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });

// 公开检查涉及判题节点和标定查询。只按管理员选中的题目检查，避免列表加载时逐题扇出。
function useProblemProgress(problem: AdminProblemSummary) {
  const check = useQuery({
    queryKey: [...problemKeys.publishCheck(problem.id), 'list', problem.updatedAt],
    queryFn: ({ signal }) => getPublishCheck(problem.id, signal),
    enabled: false,
    retry: false,
  });
  const missing = check.data?.checks.filter((item) => !item.passed);
  return { check, missing };
}

function ProblemProgress({
  problem,
  check,
  missing,
}: { problem: AdminProblemSummary } & ReturnType<typeof useProblemProgress>) {
  const labels = {
    DEPLOYMENT: '检查部署',
    CONTENT: '补全题面',
    SAMPLES: '补全样例',
    LANGUAGE: '检查语言',
    TEST_DATA: '准备数据',
    CALIBRATION: '待标定',
    ONLINE_JUDGE_NODE: '检查节点',
  };
  const progress = check.isError
    ? '检查失败，重试'
    : !check.data
      ? '检查进度'
      : check.data.ready
        ? problem.visibility === 'PUBLIC'
          ? '可作答'
          : '可以公开'
        : missing?.map((item) => labels[item.code]).join(' · ') || '查看公开检查';
  const checkedAt = check.isSuccess ? `检查于 ${checkTime.format(check.dataUpdatedAt)}` : undefined;
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        'text-muted hover:text-foreground relative z-10 h-auto max-w-full px-1 py-1 text-left whitespace-normal underline decoration-dotted underline-offset-4 hover:decoration-solid',
        check.isError && 'text-danger-soft-foreground',
      )}
      aria-label={`${progress} · ${problem.title}`}
      {...(checkedAt ? { 'aria-description': checkedAt } : {})}
      render={(props) => (
        <button {...props} title={checkedAt ? `${checkedAt}，点击重新检查` : '检查出题进度'} />
      )}
      isPending={check.isFetching}
      onPress={() => void check.refetch()}
    >
      {check.isFetching && <Spinner size="sm" color="current" />}
      <span role="status">{check.isPending ? '查进度' : progress}</span>
    </Button>
  );
}

function focusRestoredRow(link: HTMLAnchorElement | null) {
  if (!link) return;
  link.focus({ preventScroll: true });
  link.scrollIntoView({ block: 'nearest' });
}

type AdminProblemTableProps = {
  items: readonly AdminProblemSummary[];
  busy: boolean;
  list: AdminProblemSearch | undefined;
  updating: boolean;
};

export const AdminProblemTable = memo(function AdminProblemTable({
  items,
  busy,
  list,
  updating,
}: AdminProblemTableProps) {
  const anchor = useLocation({ select: (location) => location.hash });

  return (
    <section aria-label="题目" aria-busy={busy} className="@container">
      <Table>
        <Table.ScrollContainer>
          <table
            aria-label="题目"
            className={table.content({
              class:
                '[&_th]:text-muted w-full table-fixed text-left [&_td]:whitespace-normal [&_th]:py-2.5 [&_th]:text-sm [&_th]:font-medium',
            })}
          >
            <thead className={table.header()}>
              <tr>
                <th scope="col" className={table.column({ class: 'pl-3 sm:pl-5' })}>
                  题目
                </th>
                <th
                  scope="col"
                  className={table.column({ class: 'hidden w-20 px-2 @2xl:table-cell @4xl:w-1/9' })}
                >
                  可见性
                </th>
                <th
                  scope="col"
                  className={table.column({
                    class: 'hidden w-20 px-2 @2xl:table-cell @4xl:w-1/10',
                  })}
                >
                  难度
                </th>
                <th
                  scope="col"
                  className={table.column({ class: 'hidden w-44 px-2 @2xl:table-cell' })}
                >
                  出题进度
                </th>
                <th
                  scope="col"
                  className={table.column({ class: 'hidden w-1/9 px-2 @4xl:table-cell' })}
                >
                  最近更新
                </th>
                <th
                  scope="col"
                  className={table.column({ class: 'w-24 pr-3 text-right sm:pr-5 @2xl:w-44' })}
                >
                  操作
                </th>
              </tr>
            </thead>
            <tbody
              inert={updating}
              aria-hidden={updating || undefined}
              className={table.body({
                class:
                  'transition-opacity duration-150 aria-hidden:opacity-60 motion-reduce:transition-none',
              })}
            >
              {items.map((problem) => (
                <ProblemRow
                  key={problem.id}
                  problem={problem}
                  list={list}
                  updating={updating}
                  restoreFocus={anchor === adminProblemRowAnchor(problem.id)}
                />
              ))}
            </tbody>
          </table>
        </Table.ScrollContainer>
      </Table>
    </section>
  );
});

function ProblemRow({
  problem,
  list,
  updating,
  restoreFocus,
}: Pick<AdminProblemTableProps, 'list' | 'updating'> & {
  problem: AdminProblemSummary;
  restoreFocus: boolean;
}) {
  const detailSearch = list ? { list } : {};
  const { check, missing } = useProblemProgress(problem);
  // 多项缺失、检查失败和节点问题仍交给公开检查定位。只为明确的单项提供快捷入口。
  const gap =
    check.isSuccess && !check.isFetching && missing?.length === 1 ? missing[0]?.code : undefined;
  const target =
    !problem.hasTestData || gap === 'TEST_DATA'
      ? { name: '准备数据', panel: 'test-data' as const }
      : gap === 'CONTENT' || gap === 'SAMPLES'
        ? { name: '补全题面', panel: undefined }
        : gap === 'LANGUAGE'
          ? { name: '配置语言', panel: 'languages' as const }
          : gap === 'CALIBRATION'
            ? { name: '去标定', panel: 'calibration' as const }
            : { name: '公开检查', panel: 'publish' as const };
  const isPublic = problem.visibility === 'PUBLIC';
  const VisibilityIcon = isPublic ? Globe : LockKeyhole;
  const visibility = (
    <Chip variant="soft" color={isPublic ? 'success' : 'default'} size="sm">
      <VisibilityIcon aria-hidden="true" className="size-3.5" />
      <Chip.Label>{isPublic ? '已公开' : '私有'}</Chip.Label>
    </Chip>
  );
  const difficulty = (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden="true" className="inline-flex">
        <DifficultyIcon difficulty={problem.difficulty} />
      </span>
      {difficultyLabel(problem.difficulty)}
    </span>
  );
  const DataIcon = problem.hasTestData ? FolderCheck : FolderOpen;
  const testData = (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1">
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <DataIcon
          aria-hidden="true"
          className={cn(
            'size-4',
            problem.hasTestData ? 'text-success-soft-foreground' : 'text-warning-soft-foreground',
          )}
        />
        {problem.hasTestData ? '有测试数据' : '没有测试数据'}
      </span>
      {problem.status === 'ACTIVE' && problem.hasTestData && (
        <ProblemProgress problem={problem} check={check} missing={missing} />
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
    <tr className={table.row({ class: 'group/row text-default-foreground relative' })}>
      <td className={table.cell({ class: 'py-3 pr-2 pl-3 sm:pl-5' })}>
        <div className="flex min-w-0 flex-col items-start gap-1">
          <Link
            {...problemResultKeyboardProps}
            id={adminProblemRowAnchor(problem.id)}
            ref={!updating && restoreFocus ? focusRestoredRow : undefined}
            to="/admin/problems/$problemId"
            params={{ problemId: problem.id }}
            search={detailSearch}
            title={problem.title}
            className={cn(rowTarget, 'text-sm leading-snug font-semibold wrap-anywhere')}
          >
            <span className="line-clamp-2">{problem.title}</span>
          </Link>
          <div className="text-muted flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="max-w-full truncate" title={problem.slug}>
              {problem.slug}
            </span>
            {problem.status === 'ARCHIVED' && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <Archive aria-hidden="true" className="size-3" />
                已归档
              </span>
            )}
            <span className="whitespace-nowrap @4xl:hidden">{updatedAt}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 @2xl:hidden">
            {visibility}
            {difficulty}
            {testData}
          </div>
        </div>
      </td>
      <td className={table.cell({ class: 'hidden px-2 @2xl:table-cell' })}>{visibility}</td>
      <td className={table.cell({ class: 'hidden px-2 @2xl:table-cell' })}>{difficulty}</td>
      <td className={table.cell({ class: 'hidden px-2 @2xl:table-cell' })}>{testData}</td>
      <td className={table.cell({ class: 'text-muted hidden px-2 @4xl:table-cell' })}>
        {updatedAt}
      </td>
      <td className={table.cell({ class: 'pr-1 pl-0 text-right sm:pr-3' })}>
        <span className="relative z-10 inline-flex flex-wrap items-center justify-end gap-1 whitespace-nowrap">
          <ProblemPackageExportLink
            problemId={problem.id}
            title={problem.title}
            compact
            className={cn(
              'text-muted',
              problem.status === 'ACTIVE' &&
                'group-focus-within/row:opacity-100! group-hover/row:opacity-100! [@media(hover:hover)_and_(pointer:fine)]:opacity-0',
            )}
          />
          {problem.status === 'ACTIVE' && (
            <Link
              className={buttonVariants({
                variant: 'ghost',
                size: 'sm',
                class: 'text-accent-soft-foreground',
              })}
              to="/admin/problems/$problemId"
              params={{ problemId: problem.id }}
              search={{
                ...detailSearch,
                panel: target.panel,
              }}
              aria-label={`${target.name} · ${problem.title}`}
            >
              {target.name}
            </Link>
          )}
        </span>
      </td>
    </tr>
  );
}
