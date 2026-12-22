import { Button, Form, Skeleton, Typography, typographyVariants } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';

import { FormField } from '@/components/form-field';
import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import { SelectField } from '@/components/select-field';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { problemKeywordError } from '@/lib/problem-keyword';

import { adminProblemListQuery } from '../api/problems-api';
import { type AdminProblemSearch, defaultAdminProblemSearch } from '../lib/admin-problem-search';
import { AdminProblemTable } from './admin-problem-table';
import { ProblemEntryActions } from './problem-entry-actions';

export function AdminProblemListPage({
  navigate,
  search,
}: {
  navigate: (search: AdminProblemSearch) => void;
  search: AdminProblemSearch;
}) {
  const [keyword, setKeyword] = useState({ applied: search.q, value: search.q });
  const keywordError = problemKeywordError(keyword.value);
  if (keyword.applied !== search.q) {
    setKeyword({ applied: search.q, value: search.q });
  }
  const hasFilters =
    search.visibility !== undefined ||
    search.q !== defaultAdminProblemSearch.q ||
    search.status !== defaultAdminProblemSearch.status;
  const list = hasFilters || search.page !== defaultAdminProblemSearch.page ? search : undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  const changePage = (page: number) => {
    heading.current?.focus();
    navigate({ ...search, page });
  };
  const problems = useQuery({
    ...adminProblemListQuery(search),
    placeholderData: keepPreviousData,
  });
  const data = problems.isSuccess ? problems.data : undefined;
  const items = data?.items ?? [];
  const pagination = data?.pagination;
  const updating = problems.isPlaceholderData;
  const loading = problems.isPending || ((updating || problems.isFetching) && items.length === 0);
  function clearFilters() {
    setKeyword({ applied: search.q, value: '' });
    navigate(defaultAdminProblemSearch);
  }
  const state = loading ? (
    <div role="status" className="bg-surface divide-separator divide-y rounded-xl">
      <span className="sr-only">正在加载题目…</span>
      <Skeleton className="h-10 w-full rounded-t-xl" />
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-center justify-between gap-4 px-4 py-4" aria-hidden>
          <div className="grid w-1/2 gap-2">
            <Skeleton className={index % 2 ? 'h-4 w-3/4 rounded-md' : 'h-4 w-1/2 rounded-md'} />
            <Skeleton className="h-3 w-1/3 rounded-md" />
          </div>
          <Skeleton className="hidden h-6 w-16 rounded-lg md:block" />
          <Skeleton className="h-6 w-20 rounded-lg" />
        </div>
      ))}
    </div>
  ) : problems.isError ? (
    <RequestState
      variant="error"
      live="assertive"
      size="panel"
      className="bg-surface text-surface-foreground min-h-64 justify-center"
      title="题目列表加载失败"
      action={
        <Button variant="outline" onPress={() => void problems.refetch()} size="lg">
          <RotateCcw aria-hidden="true" />
          重试
        </Button>
      }
    >
      {apiErrorMessage(problems.error, '请稍后重试。')}
    </RequestState>
  ) : items.length === 0 ? (
    <RequestState
      variant="empty"
      size="panel"
      className="bg-surface text-surface-foreground min-h-64 justify-center"
      title={hasFilters ? '没有符合条件的题目' : '还没有题目'}
      action={
        hasFilters ? (
          <Button variant="outline" onPress={clearFilters}>
            清除筛选
          </Button>
        ) : undefined
      }
    >
      {null}
    </RequestState>
  ) : undefined;

  return (
    <div className="@container grid grid-cols-[minmax(0,1fr)] gap-5 py-6 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-x-3 @sm:flex-row @sm:items-center">
          <h1
            ref={heading}
            tabIndex={-1}
            className={typographyVariants({ type: 'h3' }).base({ class: 'wrap-anywhere' })}
          >
            题目管理
          </h1>
          <span role="status" className="text-muted text-sm tabular-nums empty:hidden">
            {pagination && !loading
              ? updating
                ? '正在加载题目…'
                : `共 ${pagination.totalElements} 道题`
              : null}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ProblemEntryActions list={list} />
        </div>
      </header>
      <div className="grid min-w-0 gap-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 @xl:flex-nowrap @xl:gap-3">
          <Form
            validationBehavior="aria"
            role="search"
            className="flex w-full min-w-0 items-center gap-2 @xl:max-w-96 @xl:flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (keywordError) return;
              navigate({ ...search, page: 1, q: keyword.value.trim() });
            }}
          >
            <FormField compact label="搜索题目" error={keywordError} className="flex-1">
              <SearchInput
                value={keyword.value}
                placeholder="搜索标题或标识"
                onChange={(event) => setKeyword({ applied: search.q, value: event.target.value })}
              />
            </FormField>
            <Button
              type="submit"
              isDisabled={!!keywordError}
              variant={keyword.value.trim() === search.q ? 'outline' : 'primary'}
            >
              搜索
            </Button>
          </Form>
          <div className="flex w-full min-w-0 items-center gap-2 @xl:w-auto">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 @xl:w-60">
              <SelectField
                label="题目状态"
                labelPlacement="hidden"
                value={search.status}
                onValueChange={(status) => {
                  if (status === 'ALL' || status === 'ACTIVE' || status === 'ARCHIVED')
                    navigate({ ...search, page: 1, status });
                }}
                items={[
                  { value: 'ALL', label: '全部状态' },
                  { value: 'ACTIVE', label: '在用' },
                  { value: 'ARCHIVED', label: '已归档' },
                ]}
              />
              <SelectField
                label="题目可见性"
                labelPlacement="hidden"
                value={search.visibility ?? 'ALL'}
                onValueChange={(visibility) => {
                  if (visibility === 'ALL' || visibility === 'PRIVATE' || visibility === 'PUBLIC')
                    navigate({
                      ...search,
                      page: 1,
                      visibility: visibility === 'ALL' ? undefined : visibility,
                    });
                }}
                items={[
                  { value: 'ALL', label: '全部可见性' },
                  { value: 'PRIVATE', label: '私有' },
                  { value: 'PUBLIC', label: '已公开' },
                ]}
              />
            </div>
            {hasFilters && items.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                isIconOnly
                aria-label="清除筛选"
                render={(props) => <button {...props} title="清除筛选" />}
                onPress={clearFilters}
              >
                <RotateCcw aria-hidden />
              </Button>
            )}
          </div>
        </div>
        {search.q && keyword.value.trim() !== search.q && (
          <span className="text-muted max-w-full text-sm wrap-anywhere">当前搜索“{search.q}”</span>
        )}
        {state ?? (
          <AdminProblemTable
            items={items}
            list={list}
            busy={problems.isFetching}
            updating={updating}
          />
        )}
        {pagination && !loading && pagination.totalPages > 1 && (
          <nav aria-label="题目管理分页">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <Typography type="body-sm" color="muted" className="min-w-0">
                {updating ? '更新中…' : `第 ${pagination.page} / ${pagination.totalPages} 页`}
              </Typography>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  isDisabled={updating || search.page <= 1}
                  onPress={() => changePage(search.page - 1)}
                >
                  上一页
                </Button>
                <Button
                  variant="outline"
                  isDisabled={updating || search.page >= pagination.totalPages}
                  onPress={() => changePage(search.page + 1)}
                >
                  下一页
                </Button>
              </div>
            </div>
          </nav>
        )}
      </div>
    </div>
  );
}
