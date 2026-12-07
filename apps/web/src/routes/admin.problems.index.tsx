import { createFileRoute } from '@tanstack/react-router';

import { AdminProblemListPage } from '@/features/problems/components/admin-problem-list-page';
import { adminProblemSearchSchema } from '@/features/problems/lib/admin-problem-search';

export const Route = createFileRoute('/admin/problems/')({
  validateSearch: adminProblemSearchSchema,
  component: AdminProblemsRoute,
});

function AdminProblemsRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AdminProblemListPage search={search} navigate={(next) => void navigate({ search: next })} />
  );
}
