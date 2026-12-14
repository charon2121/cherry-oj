import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Button } from '@/components/ui/button';
import { Cluster } from '@/components/ui/layout';
import { ListPageTemplate } from '@/components/ui/page-templates';
import { SearchInput } from '@/components/ui/search-input';
import { Toolbar, ToolbarFilterGroup } from '@/components/ui/toolbar';
import { Text } from '@/components/ui/typography';
import {
  adminLanguageKeys,
  listLanguageSettings,
} from '@/features/admin-languages/api/admin-languages-api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { previewPackage, restorePackage } from '../api/problem-package-api';
import { createProblem, listAdminProblems, problemKeys } from '../api/problems-api';
import { type AdminProblemSearch, defaultAdminProblemSearch } from '../lib/admin-problem-search';
import { AdminProblemCreateDialog } from './admin-problem-create-dialog';
import { AdminProblemTable } from './admin-problem-table';
import { ProblemPackageImportDialog } from './problem-package-import-dialog';
import { ProblemResultKeyboardHint } from './problem-result-keyboard';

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
  const openCreated = async (created: { id: string }) => {
    await queryClient.invalidateQueries({ queryKey: problemKeys.admin });
    await routeNavigate({
      to: '/admin/problems/$problemId',
      params: { problemId: created.id },
      search: detailSearch,
    });
  };
  const create = useMutation({ mutationFn: createProblem, onSuccess: openCreated });

  const items = problems.data?.items ?? [];
  const pagination = problems.data?.pagination;
  const state =
    problems.isPending || problems.isPlaceholderData ? (
      <AsyncState
        variant="loading"
        size="panel"
        className="border-line min-h-64 justify-center border-t"
        title="正在加载题目…"
        progressLabel="正在加载题目…"
      >
        {null}
      </AsyncState>
    ) : problems.isError ? (
      <AsyncState
        variant="error"
        size="panel"
        className="border-line min-h-64 justify-center border-t"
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
        size="panel"
        className="border-line min-h-64 justify-center border-t"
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
      width="contained"
      title="题目管理"
      titleVisible
      state={state}
      titleAction={
        <div className="flex flex-wrap gap-2">
          <ProblemPackageImportDialog
            preview={previewPackage}
            restore={async (source, slug, key) =>
              openCreated(await restorePackage(source, slug, key))
            }
          />
          <AdminProblemCreateDialog
            creating={create.isPending}
            languages={languages.data}
            languageError={languages.isError}
            loadingLanguages={languages.isFetching}
            onRetryLanguages={() => void languages.refetch()}
            onCreate={async (value) => {
              await create.mutateAsync(value);
            }}
          />
        </div>
      }
      toolbar={
        <Toolbar
          className="@container mb-4 gap-y-3"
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
              <ToolbarFilterGroup
                label="题目可见性"
                value={search.visibility ?? 'ALL'}
                onValueChange={(value) =>
                  navigate({ ...search, page: 1, visibility: value === 'ALL' ? undefined : value })
                }
                options={[
                  { value: 'ALL', label: '全部可见性' },
                  { value: 'PRIVATE', label: '私有' },
                  { value: 'PUBLIC', label: '已公开' },
                ]}
              />
              {pagination && problems.isSuccess && !problems.isPlaceholderData ? (
                <Text as="span" size="xs" tone="meta" className="tabular-nums">
                  共 {pagination.totalElements} 道题
                </Text>
              ) : null}
              {!state && items.length > 1 ? (
                <ProblemResultKeyboardHint className="sm:hidden @4xl:inline-flex" />
              ) : null}
            </div>
          }
          search={
            <form
              role="search"
              className="flex min-w-0 flex-1 basis-full items-center gap-2 @2xl:max-w-80 @2xl:basis-60"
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
      <AdminProblemTable items={items} detailSearch={detailSearch} busy={problems.isFetching} />
    </ListPageTemplate>
  );
}
