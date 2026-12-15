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
  const openCreated = async (created: { id: string }) => {
    await queryClient.invalidateQueries({ queryKey: problemKeys.admin });
    await navigate({
      to: '/admin/problems/$problemId',
      params: { problemId: created.id },
      search: { list },
    });
  };
  const create = useMutation({ mutationFn: createProblem, onSuccess: openCreated });
  return (
    <>
      <ProblemPackageImportDialog
        preview={previewPackage}
        restore={async (source, slug, key) => openCreated(await restorePackage(source, slug, key))}
      />
      <AdminProblemCreateDialog
        creating={create.isPending}
        onCreate={async (value) => {
          await create.mutateAsync(value);
        }}
      />
    </>
  );
}
