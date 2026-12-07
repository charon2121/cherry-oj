import { createFileRoute } from '@tanstack/react-router';

import { ProblemListPage } from '@/features/problems/components/problem-list-page';
import { problemCatalogSearchSchema } from '@/features/problems/lib/problem-catalog-search';

export const Route = createFileRoute('/_site/problems/')({
  validateSearch: problemCatalogSearchSchema,
  component: ProblemsRoute,
});

function ProblemsRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ProblemListPage
      search={search}
      navigate={(next) => void navigate({ search: next, hash: '' })}
    />
  );
}
