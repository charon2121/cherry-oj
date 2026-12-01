import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataList, type DataListGroup, dataListRowLinkClasses } from '@/components/ui/data-list';
import { Cluster } from '@/components/ui/layout';
import { SearchInput } from '@/components/ui/search-input';
import { ToolbarFilterGroup } from '@/components/ui/toolbar';
import { Heading, Text } from '@/components/ui/typography';
import {
  adminLanguageKeys,
  listLanguageSettings,
} from '@/features/admin-languages/api/admin-languages-api';
import type { AdminProblemSummary } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

import { createProblem, listAdminProblems, problemKeys } from '../api/problems-api';
import { AdminProblemCreateDialog } from './admin-problem-create-dialog';
import { DifficultyBadge, DifficultyIcon } from './difficulty-icon';

export type AdminProblemSearch = { page: number; q: string; status: 'ALL' | 'ACTIVE' | 'ARCHIVED' };

const updatedAtFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });

// 按可见性分组：私有题目就是草稿，管理员进来先看还有哪些没公开。组的顺序固定，空组不渲染。
function groupByVisibility(items: readonly AdminProblemSummary[]) {
  const groups: DataListGroup<AdminProblemSummary>[] = [];
  const drafts = items.filter((item) => item.visibility === 'PRIVATE');
  const published = items.filter((item) => item.visibility === 'PUBLIC');
  if (drafts.length > 0)
    groups.push({ key: 'private', label: '私有', count: drafts.length, rows: drafts });
  if (published.length > 0) {
    groups.push({ key: 'public', label: '已公开', count: published.length, rows: published });
  }
  return groups;
}

export function AdminProblemListPage({
  navigate,
  search,
}: {
  navigate: (search: AdminProblemSearch) => void;
  search: AdminProblemSearch;
}) {
  const queryClient = useQueryClient();
  const languages = useQuery({
    queryKey: adminLanguageKeys.all,
    queryFn: ({ signal }) => listLanguageSettings(signal),
  });
  const routeNavigate = useNavigate();
  const [keyword, setKeyword] = useState(search.q);
  const problems = useQuery({
    queryKey: problemKeys.adminList(search.q, search.status, search.page),
    queryFn: ({ signal }) => listAdminProblems(search.q, search.status, search.page, signal),
    placeholderData: keepPreviousData,
  });
  const create = useMutation({
    mutationFn: createProblem,
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: problemKeys.admin });
      await routeNavigate({ to: '/admin/problems/$problemId', params: { problemId: created.id } });
    },
  });

  const items = problems.data?.items ?? [];

  const state = problems.isPending ? (
    <AsyncState variant="loading" size="page" title="正在加载题目…" progressLabel="正在加载题目…">
      {null}
    </AsyncState>
  ) : problems.isError ? (
    <AsyncState
      variant="error"
      size="page"
      title="题目列表加载失败"
      action={
        <Button variant="secondary" onClick={() => void problems.refetch()}>
          <RotateCcw aria-hidden="true" />
          重试
        </Button>
      }
    >
      {apiErrorMessage(problems.error, '请稍后重试。')}
    </AsyncState>
  ) : items.length === 0 ? (
    <AsyncState variant="empty" size="page" title="没有符合条件的题目">
      {null}
    </AsyncState>
  ) : undefined;

  return (
    <div className="px-gutter-phone sm:px-gutter-tablet lg:px-gutter-desktop mx-auto max-w-[74rem] min-w-0 py-6 sm:py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <Heading level={1} size="2xl">
          题目管理
        </Heading>
        <AdminProblemCreateDialog
          creating={create.isPending}
          languages={languages.data}
          onCreate={async (value) => {
            await create.mutateAsync(value);
          }}
        />
      </div>

      <div className="min-w-0 space-y-5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <ToolbarFilterGroup
            label="题目状态"
            value={search.status}
            onValueChange={(status) => navigate({ ...search, page: 1, status })}
            options={[
              { value: 'ALL', label: '全部' },
              { value: 'ACTIVE', label: '在用' },
              { value: 'ARCHIVED', label: '已归档' },
            ]}
          />
          <form
            className="flex min-w-0 flex-1 items-center sm:max-w-72"
            onSubmit={(event) => {
              event.preventDefault();
              navigate({ ...search, page: 1, q: keyword.trim() });
            }}
          >
            <SearchInput
              aria-label="搜索题目"
              value={keyword}
              maxLength={100}
              placeholder="标题或标识"
              containerClassName="w-full"
              onChange={(event) => setKeyword(event.target.value)}
            />
            <button type="submit" className="sr-only">
              搜索
            </button>
          </form>
        </div>

        {state ?? (
          <DataList
            caption="题目"
            align="spread"
            groups={groupByVisibility(items)}
            rowKey={(problem) => problem.id}
            rowInteractive
            aria-busy={problems.isFetching}
            renderRow={(problem) => ({
              leading: <DifficultyIcon difficulty={problem.difficulty} />,
              title: (
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <Link
                    to="/admin/problems/$problemId"
                    params={{ problemId: problem.id }}
                    className={cn(dataListRowLinkClasses, 'font-heading truncate')}
                  >
                    {problem.title}
                  </Link>
                  <span className="text-fg-meta hidden truncate font-mono text-xs sm:inline">
                    {problem.slug}
                  </span>
                </span>
              ),
              trailing: (
                <>
                  <DifficultyBadge difficulty={problem.difficulty} />
                  {problem.status === 'ARCHIVED' ? (
                    <Badge dot variant="neutral">
                      已归档
                    </Badge>
                  ) : null}
                  <Badge dot variant={problem.hasTestData ? 'success' : 'warning'}>
                    {problem.hasTestData ? '有测试数据' : '没有测试数据'}
                  </Badge>
                  <time
                    dateTime={problem.updatedAt}
                    className="text-fg-meta w-12 text-right font-mono text-xs tabular-nums"
                  >
                    {updatedAtFormat.format(new Date(problem.updatedAt))}
                  </time>
                </>
              ),
              meta: (
                <span className="flex flex-col items-end">
                  {problem.status === 'ARCHIVED' ? <span>已归档</span> : null}
                  <span>{problem.hasTestData ? '有测试数据' : '没有测试数据'}</span>
                </span>
              ),
            })}
          />
        )}

        {problems.data && problems.data.pagination.totalPages > 1 ? (
          <nav aria-label="题目管理分页" className="pt-1">
            <Cluster justify="between" gap={3}>
              <Text size="sm" tone="muted">
                第 {problems.data.pagination.page} / {problems.data.pagination.totalPages} 页
              </Text>
              <Cluster gap={2}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={search.page <= 1}
                  onClick={() => navigate({ ...search, page: search.page - 1 })}
                >
                  上一页
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={search.page >= problems.data.pagination.totalPages}
                  onClick={() => navigate({ ...search, page: search.page + 1 })}
                >
                  下一页
                </Button>
              </Cluster>
            </Cluster>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
