import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { useAdminId } from '@/features/auth/lib/admin-id';
import type { CreateProblemRequest } from '@/generated/api/types.gen';

import { previewPackage, restorePackage } from '../api/problem-package-api';
import { createProblem, problemKeys } from '../api/problems-api';
import type { AdminProblemSearch } from '../lib/admin-problem-search';
import { AdminProblemCreateDialog } from './admin-problem-create-dialog';
import { ProblemPackageImportDialog } from './problem-package-import-dialog';

export function ProblemEntryActions({ list }: { list?: AdminProblemSearch | undefined }) {
  const navigate = useNavigate();
  const expectedUserId = useAdminId();
  const queryClient = useQueryClient();
  const openCreated = async (created: { id: string }) => {
    // 不让创建前就发出的搜索结果把新题覆盖掉，也不为即将离开的列表多等一次请求。
    const queryKey = [...problemKeys.admin, 'list'];
    await queryClient.cancelQueries({ queryKey });
    await queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    await navigate({
      to: '/admin/problems/$problemId',
      params: { problemId: created.id },
      search: { list },
    });
  };
  const create = useMutation({
    mutationFn: (request: CreateProblemRequest) => createProblem(expectedUserId, request),
    onSuccess: (created) => {
      // 创建接口返回完整题目，题包导入只返回标识，后者仍需读取详情。
      queryClient.setQueryData(problemKeys.adminProblem(created.id), created);
      return openCreated(created);
    },
  });
  return (
    <>
      <ProblemPackageImportDialog
        preview={previewPackage.bind(null, expectedUserId)}
        restore={async (source, slug, key) =>
          openCreated(await restorePackage(expectedUserId, source, slug, key))
        }
      />
      <AdminProblemCreateDialog
        key={expectedUserId}
        adminId={expectedUserId}
        creating={create.isPending}
        onCreate={async (values) => {
          await create.mutateAsync(values);
        }}
      />
    </>
  );
}
