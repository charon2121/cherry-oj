import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';

import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import { SelectField } from '@/components/select-field';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { listAdminProblems, problemKeys } from '../api/problems-api';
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
  if (keyword.applied !== search.q) {
    setKeyword({ applied: search.q, value: search.q });
  }
  const hasFilters =
    search.visibility !== undefined ||
    search.q !== defaultAdminProblemSearch.q ||
    search.status !== defaultAdminProblemSearch.status;
  const detailSearch =
    hasFilters || search.page !== defaultAdminProblemSearch.page ? { list: search } : {};
  const problems = useQuery({
    queryKey: problemKeys.adminList(search.q, search.status, search.page, search.visibility),
    queryFn: ({ signal }) =>
      listAdminProblems(search.q, search.status, search.page, signal, search.visibility),
    placeholderData: keepPreviousData,
  });
  const items = problems.data?.items ?? [];
  const pagination = problems.data?.pagination;
  const state =
    problems.isPending || problems.isPlaceholderData ? (
      <RequestState
        variant="loading"
        size="panel"
        className="border-border min-h-64 justify-center border-t"
        title="正在加载题目…"
        progressLabel="正在加载题目…"
      >
        {null}
      </RequestState>
    ) : problems.isError ? (
      <RequestState
        variant="error"
        size="panel"
        className="border-border min-h-64 justify-center border-t"
        title="题目列表加载失败"
        action={
          <Button variant="outline" onClick={() => void problems.refetch()} size="lg">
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
        className="border-border min-h-64 justify-center border-t"
        title={hasFilters ? '没有符合条件的题目' : '还没有题目'}
        action={
          hasFilters ? (
            <Button
              variant="outline"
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
      </RequestState>
    ) : undefined;

  return (
    <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">题目管理</h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ProblemEntryActions list={detailSearch.list} />
        </div>
      </header>
      <div className="min-w-0">
        <div className="min-w-0">
          <div className="list-toolbar">
            <form
              role="search"
              className="list-search"
              onSubmit={(event) => {
                event.preventDefault();
                navigate({ ...search, page: 1, q: keyword.value.trim() });
              }}
            >
              <SearchInput
                aria-label="搜索题目"
                value={keyword.value}
                maxLength={100}
                placeholder="搜索标题或标识"
                containerClassName="min-h-8 flex-1"
                onChange={(event) => setKeyword({ applied: search.q, value: event.target.value })}
              />
              <Button
                type="submit"
                variant={keyword.value.trim() === search.q ? 'outline' : 'default'}
              >
                搜索
              </Button>
            </form>
            <div className="grid w-full min-w-0 grid-cols-2 gap-2 sm:w-60">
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
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2 py-3 text-xs">
            <span role="status" className="text-muted-foreground tabular-nums">
              {pagination && problems.isSuccess && !problems.isPlaceholderData
                ? `共 ${pagination.totalElements} 道题`
                : null}
            </span>
            {search.q && <span className="max-w-full wrap-anywhere">搜索“{search.q}”</span>}
            {hasFilters && items.length > 0 && (
              <Button
                variant="link"
                type="button"
                className="h-auto gap-1 p-0 text-xs"
                onClick={() => {
                  setKeyword({ applied: search.q, value: '' });
                  navigate(defaultAdminProblemSearch);
                }}
              >
                清除筛选
              </Button>
            )}
          </div>
          {state ?? (
            <AdminProblemTable
              items={items}
              detailSearch={detailSearch}
              busy={problems.isFetching}
            />
          )}
        </div>
        {pagination && pagination.totalPages > 1 && !problems.isPlaceholderData && (
          <nav aria-label="题目管理分页" className="pt-4">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <p className="text-muted-foreground min-w-0 text-sm">
                第 {pagination.page} / {pagination.totalPages} 页
              </p>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  disabled={search.page <= 1}
                  onClick={() => navigate({ ...search, page: search.page - 1 })}
                >
                  上一页
                </Button>
                <Button
                  variant="outline"
                  disabled={search.page >= pagination.totalPages}
                  onClick={() => navigate({ ...search, page: search.page + 1 })}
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
