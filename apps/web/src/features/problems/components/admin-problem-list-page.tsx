import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronRight, Globe, LockKeyhole, RotateCcw } from 'lucide-react';
import { useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataList, type DataListGroup, dataListRowLinkClasses } from '@/components/ui/data-list';
import { Cluster } from '@/components/ui/layout';
import { ListPageTemplate } from '@/components/ui/page-templates';
import { SearchInput } from '@/components/ui/search-input';
import { Toolbar, ToolbarFilterGroup } from '@/components/ui/toolbar';
import { Text } from '@/components/ui/typography';
import {
  adminLanguageKeys,
  listLanguageSettings,
} from '@/features/admin-languages/api/admin-languages-api';
import type { AdminProblemSummary } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

import { createProblem, listAdminProblems, problemKeys } from '../api/problems-api';
import { type AdminProblemSearch, defaultAdminProblemSearch } from '../lib/admin-problem-search';
import { AdminProblemCreateDialog } from './admin-problem-create-dialog';
import { DifficultyBadge, DifficultyIcon } from './difficulty-icon';
import { ProblemResultKeyboardHint, problemResultKeyboardProps } from './problem-result-keyboard';

const updatedAtFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
const updatedAtTooltipFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });

// 按可见性分组：私有题目就是草稿，管理员进来先看还有哪些没公开。组的顺序固定，空组不渲染。
function groupByVisibility(items: readonly AdminProblemSummary[]) {
  const groups: DataListGroup<AdminProblemSummary>[] = [];
  const drafts = items.filter((item) => item.visibility === 'PRIVATE');
  const published = items.filter((item) => item.visibility === 'PUBLIC');
  if (drafts.length > 0) {
    groups.push({
      key: 'private',
      label: '私有',
      icon: <LockKeyhole aria-hidden="true" className="text-fg-muted size-4" />,
      count: drafts.length,
      rows: drafts,
    });
  }
  if (published.length > 0) {
    groups.push({
      key: 'public',
      label: '已公开',
      icon: <Globe aria-hidden="true" className="text-fg-muted size-4" />,
      count: published.length,
      rows: published,
    });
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
  const [keyword, setKeyword] = useState({ applied: search.q, value: search.q });
  if (keyword.applied !== search.q) {
    setKeyword({ applied: search.q, value: search.q });
  }
  const hasFilters =
    search.q !== defaultAdminProblemSearch.q || search.status !== defaultAdminProblemSearch.status;
  const detailSearch =
    hasFilters || search.page !== defaultAdminProblemSearch.page ? { list: search } : {};
  const problems = useQuery({
    queryKey: problemKeys.adminList(search.q, search.status, search.page),
    queryFn: ({ signal }) => listAdminProblems(search.q, search.status, search.page, signal),
    placeholderData: keepPreviousData,
  });
  const create = useMutation({
    mutationFn: createProblem,
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: problemKeys.admin });
      await routeNavigate({
        to: '/admin/problems/$problemId',
        params: { problemId: created.id },
        search: detailSearch,
      });
    },
  });

  const items = problems.data?.items ?? [];
  const pagination = problems.data?.pagination;
  const state =
    problems.isPending || problems.isPlaceholderData ? (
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
      <AsyncState
        variant="empty"
        size="page"
        title={hasFilters ? '没有符合条件的题目' : '还没有题目'}
        action={
          hasFilters ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setKeyword({ applied: search.q, value: '' });
                navigate(defaultAdminProblemSearch);
              }}
            >
              清除筛选
            </Button>
          ) : undefined
        }
      >
        {null}
      </AsyncState>
    ) : undefined;

  return (
    <ListPageTemplate
      width="column"
      title="题目管理"
      titleVisible
      className="sm:py-8"
      state={state}
      titleAction={
        <AdminProblemCreateDialog
          creating={create.isPending}
          languages={languages.data}
          onCreate={async (value) => {
            await create.mutateAsync(value);
          }}
        />
      }
      toolbar={
        <Toolbar
          className="border-border bg-panel shadow-subtle rounded-card @container mb-5 border p-2.5 sm:p-3"
          filters={
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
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
              {pagination && problems.isSuccess && !problems.isPlaceholderData ? (
                <Text as="span" size="xs" tone="meta" className="tabular-nums">
                  共 {pagination.totalElements} 道题
                </Text>
              ) : null}
              {!state && items.length > 1 ? <ProblemResultKeyboardHint /> : null}
            </div>
          }
          search={
            <form
              role="search"
              className="flex min-w-0 flex-1 basis-full items-center gap-2 @xl:max-w-96 @xl:basis-64"
              onSubmit={(event) => {
                event.preventDefault();
                navigate({ ...search, page: 1, q: keyword.value.trim() });
              }}
            >
              <SearchInput
                aria-label="搜索题目"
                value={keyword.value}
                maxLength={100}
                placeholder="标题或标识"
                containerClassName="min-h-8 flex-1"
                onChange={(event) => setKeyword({ applied: search.q, value: event.target.value })}
              />
              <Button type="submit" variant="secondary" size="sm">
                搜索
              </Button>
            </form>
          }
        />
      }
      pagination={
        pagination && pagination.totalPages > 1 ? (
          <nav aria-label="题目管理分页" className="pt-1">
            <Cluster justify="between" gap={3}>
              <Text size="sm" tone="muted">
                第 {pagination.page} / {pagination.totalPages} 页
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
                  disabled={search.page >= pagination.totalPages}
                  onClick={() => navigate({ ...search, page: search.page + 1 })}
                >
                  下一页
                </Button>
              </Cluster>
            </Cluster>
          </nav>
        ) : undefined
      }
    >
      <DataList
        caption="题目"
        align="spread"
        groups={groupByVisibility(items)}
        rowKey={(problem) => problem.id}
        rowInteractive
        aria-busy={problems.isFetching}
        renderRow={(problem) => {
          const updatedAt = new Date(problem.updatedAt);
          const updatedAtLabel = `更新于 ${updatedAtTooltipFormat.format(updatedAt)}`;
          const archived =
            problem.status === 'ARCHIVED' ? (
              <Badge dot variant="neutral">
                已归档
              </Badge>
            ) : null;
          const metadata = (
            <>
              <span className="lg:w-20">
                <DifficultyBadge difficulty={problem.difficulty} className="whitespace-nowrap" />
              </span>
              <span className="lg:w-28">
                <Badge
                  dot
                  variant={problem.hasTestData ? 'success' : 'warning'}
                  className="whitespace-nowrap"
                >
                  {problem.hasTestData ? '有测试数据' : '没有测试数据'}
                </Badge>
              </span>
              <time
                aria-label={updatedAtLabel}
                dateTime={problem.updatedAt}
                title={updatedAtLabel}
                className="text-fg-meta hidden font-mono text-xs tabular-nums sm:inline lg:w-12 lg:text-right"
              >
                {updatedAtFormat.format(updatedAt)}
              </time>
            </>
          );

          return {
            leading: (
              <span
                aria-hidden="true"
                className="bg-surface-subtle rounded-item grid size-8 place-items-center"
              >
                <DifficultyIcon difficulty={problem.difficulty} />
              </span>
            ),
            title: (
              <span className="flex min-w-0 flex-col gap-0.5">
                <Link
                  {...problemResultKeyboardProps}
                  to="/admin/problems/$problemId"
                  params={{ problemId: problem.id }}
                  search={detailSearch}
                  className={cn(
                    dataListRowLinkClasses,
                    'font-heading line-clamp-2 wrap-anywhere whitespace-normal lg:line-clamp-1',
                  )}
                >
                  {problem.title}
                </Link>
                <span className="hidden min-w-0 items-center gap-2 sm:flex">
                  <span className="text-fg-meta truncate font-mono text-xs">{problem.slug}</span>
                  {archived && <span className="hidden shrink-0 lg:inline-flex">{archived}</span>}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5 lg:hidden">
                  {metadata}
                  {archived}
                </span>
              </span>
            ),
            trailing: (
              <span className="hidden items-center gap-2.5 lg:flex">
                {metadata}
                <ChevronRight aria-hidden="true" className="text-fg-meta size-4" />
              </span>
            ),
          };
        }}
      />
    </ListPageTemplate>
  );
}
