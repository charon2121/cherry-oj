import { Link } from '@tanstack/react-router';
import { Archive, Globe, LockKeyhole } from 'lucide-react';

import { dataListRowLinkClasses } from '@/components/ui/data-list';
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

import type { AdminProblemSearch } from '../lib/admin-problem-search';
import { DifficultyIcon, difficultyLabel } from './difficulty-icon';
import { ProblemPackageExportLink } from './problem-package-export-link';
import { problemResultKeyboardProps } from './problem-result-keyboard';

const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });

type AdminProblemTableProps = {
  items: readonly AdminProblemSummary[];
  busy: boolean;
  detailSearch: { list?: AdminProblemSearch };
};

export function AdminProblemTable({ items, busy, detailSearch }: AdminProblemTableProps) {
  return (
    <section aria-label="题目" aria-busy={busy} className="border-line @container border-y">
      <Table aria-label="题目" className="table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className="pl-2">
              题目
            </TableHead>
            <TableHead scope="col" className="hidden w-20 px-2 @2xl:table-cell @4xl:w-1/9">
              可见性
            </TableHead>
            <TableHead scope="col" className="hidden w-20 px-2 @2xl:table-cell @4xl:w-1/10">
              难度
            </TableHead>
            <TableHead scope="col" className="hidden w-28 px-2 @2xl:table-cell @4xl:w-1/7">
              测试数据
            </TableHead>
            <TableHead scope="col" className="hidden w-1/9 px-2 @4xl:table-cell">
              最近更新
            </TableHead>
            <TableHead scope="col" className="w-16 pr-2 text-right">
              操作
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
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    problem.hasTestData ? 'bg-success' : 'bg-warning',
                  )}
                />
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
              <TableRow key={problem.id} className="text-fg-muted relative text-xs">
                <TableCell className="py-3.5 pr-2 pl-2">
                  <div className="flex min-w-0 flex-col items-start gap-1">
                    <Link
                      {...problemResultKeyboardProps}
                      to="/admin/problems/$problemId"
                      params={{ problemId: problem.id }}
                      search={detailSearch}
                      title={problem.title}
                      className={cn(
                        dataListRowLinkClasses,
                        'font-heading text-15 leading-snug wrap-anywhere',
                      )}
                    >
                      <span className="line-clamp-2">{problem.title}</span>
                    </Link>
                    <div className="text-fg-meta flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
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
                <TableCell className="text-fg-meta hidden px-2 @4xl:table-cell">
                  {updatedAt}
                </TableCell>
                <TableCell className="pr-0 pl-0 text-right">
                  <span className="relative z-10 inline-flex">
                    <ProblemPackageExportLink
                      problemId={problem.id}
                      title={problem.title}
                      compact
                    />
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
