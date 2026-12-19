import {
  Button,
  buttonVariants,
  Chip,
  cn,
  Spinner,
  Table,
  tableVariants,
  Tooltip,
} from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import {
  Archive,
  ArrowRight,
  FolderCheck,
  FolderOpen,
  Globe,
  LockKeyhole,
  RefreshCw,
} from 'lucide-react';
import { memo, useId } from 'react';

import { rowTarget } from '@/components/problem-results';
import type { AdminProblemSummary } from '@/generated/api';

import { publishCheckOptions } from '../api/problems-api';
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
    ...publishCheckOptions(problem),
    enabled: false,
  });
  const missing = check.data?.checks.filter((item) => !item.passed);
  return { check, missing };
}

type ProblemProgressProps = { problem: AdminProblemSummary } & ReturnType<
  typeof useProblemProgress
>;

function progressText({ problem, check, missing }: ProblemProgressProps) {
  const labels = {
    DEPLOYMENT: '部署待检查',
    CONTENT: '题面待补全',
    SAMPLES: '样例待补全',
    LANGUAGE: '语言待检查',
    TEST_DATA: '缺少测试数据',
    CALIBRATION: '未设置限制',
    ONLINE_JUDGE_NODE: '节点待检查',
  };
  if (check.isFetching) return '检查中…';
  if (check.isError) return '检查失败';
  if (!check.data) return '有测试数据';
  if (check.data.ready) return problem.visibility === 'PUBLIC' ? '可作答' : '可以公开';
  if (missing && missing.length > 1) return `${missing.length} 项待处理`;
  const issue = missing?.[0];
  return issue ? (labels[issue.code] ?? '待检查') : '待检查';
}

function ProblemProgress(props: ProblemProgressProps) {
  const { problem, check } = props;
  const checkedTimeId = useId();
  const checkedAt = check.isSuccess ? `检查于 ${checkTime.format(check.dataUpdatedAt)}` : undefined;
  return (
    <span className="inline-flex w-28 max-w-full items-center justify-between gap-1">
      <span
        role="status"
        className={cn(
          'text-muted min-w-0 text-pretty',
          check.isSuccess &&
            !check.isFetching &&
            (check.data.ready ? 'text-success-soft-foreground' : 'text-warning-soft-foreground'),
          check.isError && !check.isFetching && 'text-danger-soft-foreground',
        )}
      >
        {progressText(props)}
      </span>
      {checkedAt && (
        <span id={checkedTimeId} hidden>
          {checkedAt}
        </span>
      )}
      <Tooltip delay={500}>
        <Button
          variant="ghost"
          size="sm"
          isIconOnly
          className="text-muted hover:text-foreground relative z-10"
          aria-label={`检查进度 · ${problem.title}`}
          {...(checkedAt ? { 'aria-describedby': checkedTimeId } : {})}
          isPending={check.isFetching}
          onPress={() => void check.refetch()}
        >
          {check.isFetching ? (
            <Spinner size="sm" color="current" aria-hidden />
          ) : (
            <RefreshCw aria-hidden />
          )}
        </Button>
        <Tooltip.Content>
          {checkedAt ? `${checkedAt}，重新检查` : check.isError ? '重试检查' : '检查出题进度'}
        </Tooltip.Content>
      </Tooltip>
    </span>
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
                  className={table.column({ class: 'hidden w-36 px-2 @2xl:table-cell @4xl:w-40' })}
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
                  className={table.column({ class: 'w-28 pr-3 text-right sm:pr-5 @2xl:w-40' })}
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
  const isPublic = problem.visibility === 'PUBLIC';
  const target =
    !problem.hasTestData || gap === 'TEST_DATA'
      ? { name: '准备数据', panel: 'test-data' as const }
      : gap === 'CONTENT' || gap === 'SAMPLES'
        ? { name: '补全题面', panel: undefined }
        : gap === 'LANGUAGE'
          ? { name: '配置语言', panel: 'languages' as const }
          : gap === 'CALIBRATION'
            ? { name: '设置限制', panel: 'calibration' as const }
            : { name: isPublic ? '公开设置' : '公开检查', panel: 'publish' as const };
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
  const testData =
    problem.status === 'ACTIVE' && problem.hasTestData ? (
      <ProblemProgress problem={problem} check={check} missing={missing} />
    ) : (
      <span className="text-muted inline-flex items-center gap-1.5 whitespace-nowrap">
        {problem.hasTestData ? (
          <FolderCheck aria-hidden className="size-4" />
        ) : (
          <FolderOpen aria-hidden className="text-warning-soft-foreground size-4" />
        )}
        {problem.hasTestData ? '有测试数据' : '没有测试数据'}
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
    <tr className={table.row({ class: 'text-default-foreground relative' })}>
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
            className={cn(
              rowTarget,
              'hover:text-accent-soft-foreground text-sm leading-snug font-semibold wrap-anywhere underline-offset-4 hover:underline focus-visible:underline',
            )}
          >
            <span className="line-clamp-2">{problem.title}</span>
          </Link>
          <div className="text-muted flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="min-w-0 flex-1 truncate font-mono" title={problem.slug}>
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
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 @2xl:hidden">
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
            className="text-muted hover:text-foreground"
          />
          {problem.status === 'ACTIVE' && (
            <Link
              className={buttonVariants({
                variant: 'ghost',
                size: 'sm',
                class:
                  'text-accent-soft-foreground gap-1 px-1.5 @2xl:min-w-24 @2xl:justify-end @2xl:px-2',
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
              <ArrowRight aria-hidden className="hidden @2xl:block" />
            </Link>
          )}
        </span>
      </td>
    </tr>
  );
}
