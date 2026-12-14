import { z } from 'zod';

export const defaultAdminProblemSearch = { page: 1, q: '', status: 'ALL' } as const;

export const adminProblemSearchSchema = z.object({
  page: z.coerce
    .number()
    .int()
    .min(1)
    .catch(defaultAdminProblemSearch.page)
    .default(defaultAdminProblemSearch.page),
  q: z.string().max(100).catch(defaultAdminProblemSearch.q).default(defaultAdminProblemSearch.q),
  visibility: z.enum(['PRIVATE', 'PUBLIC']).optional().catch(undefined),
  status: z
    .enum(['ALL', 'ACTIVE', 'ARCHIVED'])
    .catch(defaultAdminProblemSearch.status)
    .default(defaultAdminProblemSearch.status),
});

export type AdminProblemSearch = z.output<typeof adminProblemSearchSchema>;
