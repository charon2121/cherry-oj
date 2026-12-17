import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { adminProblemListQuery } from '@/features/problems/api/problems-api';
import {
  AdminProblemWorkbench,
  type ProblemWorkbenchPanel,
} from '@/features/problems/components/admin-problem-workbench';
import {
  adminProblemSearchSchema,
  defaultAdminProblemSearch,
} from '@/features/problems/lib/admin-problem-search';

const searchSchema = z.object({
  panel: z
    .enum(['languages', 'test-data', 'calibration', 'publish', 'authoring'])
    .optional()
    .catch(undefined),
  list: adminProblemSearchSchema.optional().catch(undefined),
});

export const Route = createFileRoute('/admin/problems/$problemId')({
  validateSearch: searchSchema,
  component: ProblemWorkbenchRoute,
});

function ProblemWorkbenchRoute() {
  const { problemId } = Route.useParams();
  const { list, panel } = Route.useSearch();
  // 长时间编辑也只保留来源页的缓存。保存使列表失效，回到列表再刷新。
  useQuery({
    ...adminProblemListQuery(list ?? defaultAdminProblemSearch),
    enabled: false,
    notifyOnChangeProps: [],
  });
  const navigate = Route.useNavigate();
  return (
    <AdminProblemWorkbench
      problemId={problemId}
      panel={panel}
      onPanelChange={(next: ProblemWorkbenchPanel | undefined) =>
        void navigate({
          search: (previous) => ({ ...previous, panel: next }),
          replace: true,
          resetScroll: false,
        })
      }
    />
  );
}
