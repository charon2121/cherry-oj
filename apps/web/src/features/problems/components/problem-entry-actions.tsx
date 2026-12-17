import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { previewPackage, restorePackage } from '../api/problem-package-api';
import { createProblem, problemKeys } from '../api/problems-api';
import type { AdminProblemSearch } from '../lib/admin-problem-search';
import { AdminProblemCreateDialog } from './admin-problem-create-dialog';
import { ProblemPackageImportDialog } from './problem-package-import-dialog';

export function ProblemEntryActions({ list }: { list?: AdminProblemSearch | undefined }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const openCreated = async (created: { id: string }, panel?: 'test-data') => {
    // 不让创建前就发出的搜索结果把新题覆盖掉，也不为即将离开的列表多等一次请求。
    const queryKey = [...problemKeys.admin, 'list'];
    await queryClient.cancelQueries({ queryKey });
    await queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    await navigate({
      to: '/admin/problems/$problemId',
      params: { problemId: created.id },
      search: { list, panel },
    });
  };
  const create = useMutation({
    mutationFn: ({
      values,
    }: {
      values: Parameters<typeof createProblem>[0];
      start: 'statement' | 'test-data';
    }) => createProblem(values),
    onSuccess: (created, { start }) => {
      // 创建接口返回完整题目，题包导入只返回标识，后者仍需读取详情。
      queryClient.setQueryData(problemKeys.adminProblem(created.id), created);
      return openCreated(created, start === 'test-data' ? start : undefined);
    },
  });
  return (
    <>
      <ProblemPackageImportDialog
        preview={previewPackage}
        restore={async (source, slug, key) => openCreated(await restorePackage(source, slug, key))}
      />
      <AdminProblemCreateDialog
        creating={create.isPending}
        onCreate={async (values, start) => {
          await create.mutateAsync({ values, start });
        }}
      />
    </>
  );
}
