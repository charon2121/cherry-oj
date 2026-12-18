import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { AdminDashboardPage } from '@/app/pages/admin-dashboard-page';
import { languageIdSchema } from '@/features/languages/language';
import { adminProblemSearchSchema } from '@/features/problems/lib/admin-problem-search';

export const Route = createFileRoute('/admin/')({
  validateSearch: z.object({
    nodeLanguage: languageIdSchema.optional().catch(undefined),
    problemId: z.uuid().optional().catch(undefined),
    list: adminProblemSearchSchema.optional().catch(undefined),
  }),
  component: AdminDashboardRoute,
});

function AdminDashboardRoute() {
  const { problemId, list, nodeLanguage } = Route.useSearch();
  return (
    <AdminDashboardPage returnProblemId={problemId} returnList={list} nodeLanguage={nodeLanguage} />
  );
}
