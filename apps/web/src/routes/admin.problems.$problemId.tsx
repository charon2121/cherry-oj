import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import {
  AdminProblemWorkbench,
  type ProblemWorkbenchPanel,
} from '@/features/problems/components/admin-problem-workbench';
import { adminProblemSearchSchema } from '@/features/problems/lib/admin-problem-search';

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
  const { panel } = Route.useSearch();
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
