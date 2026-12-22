import { z } from 'zod';

import { visibilityValues } from '@/generated/states';
import { problemKeywordSchema } from '@/lib/problem-keyword';

export const defaultAdminProblemSearch = { page: 1, q: '', status: 'ALL' } as const;

export const adminProblemSearchSchema = z.object({
  page: z.coerce
    .number()
    .int()
    .min(1)
    .catch(defaultAdminProblemSearch.page)
    .default(defaultAdminProblemSearch.page),
  q: problemKeywordSchema.catch(defaultAdminProblemSearch.q).default(defaultAdminProblemSearch.q),
  visibility: z.enum(visibilityValues).optional().catch(undefined),
  status: z
    .enum(['ALL', 'ACTIVE', 'ARCHIVED'])
    .catch(defaultAdminProblemSearch.status)
    .default(defaultAdminProblemSearch.status),
});

export function adminProblemRowAnchor(id: string) {
  return `admin-problem-${id}`;
}

export function adminProblemListLink(detail?: {
  search: { list?: AdminProblemSearch | undefined };
  params: { problemId: string };
}) {
  return {
    to: '/admin/problems' as const,
    search: detail?.search.list ?? defaultAdminProblemSearch,
    hash: detail ? adminProblemRowAnchor(detail.params.problemId) : '',
  };
}

export type AdminProblemSearch = z.output<typeof adminProblemSearchSchema>;
