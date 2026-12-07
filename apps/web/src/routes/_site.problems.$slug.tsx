import { createFileRoute } from '@tanstack/react-router';

import { ProblemDetailPage } from '@/features/problems/components/problem-detail-page';
import { problemCatalogSearchSchema } from '@/features/problems/lib/problem-catalog-search';
import { historySearchSchema } from '@/features/submissions/submission-history-api';

export const Route = createFileRoute('/_site/problems/$slug')({
  validateSearch: historySearchSchema.extend({
    catalog: problemCatalogSearchSchema.optional().catch(undefined),
  }),
  component: ProblemRoute,
});

function ProblemRoute() {
  return <ProblemDetailPage slug={Route.useParams().slug} />;
}
