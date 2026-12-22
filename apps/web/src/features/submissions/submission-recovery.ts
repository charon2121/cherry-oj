import { z } from 'zod';

import { languageIdSchema } from '@/features/languages/language';
import { answerMaxBytes, utf8Size } from '@/lib/source-size';

const source = z.string().refine((value) => utf8Size(value) <= answerMaxBytes);
export const recoverySchema = z.object({
  key: z.string().uuid(),
  body: z.object({
    problemId: z.string().uuid(),
    languageId: languageIdSchema,
    source,
  }),
  submissionId: z.string().uuid().optional(),
});
export type SubmissionRecovery = z.infer<typeof recoverySchema>;
export function recoveryKey(userId: string, problemId: string, languageId: string) {
  return `cherry-oj.submission.v2:${userId}:${problemId}:${languageIdSchema.parse(languageId)}`;
}
export function loadRecovery(key: string): SubmissionRecovery | undefined {
  const value = localStorage.getItem(key);
  if (!value) return undefined;
  const result = recoverySchema.safeParse(JSON.parse(value) as unknown);
  if (!result.success)
    throw new Error('本机提交恢复记录无法读取，请保留当前代码并通过原提交链接查询。');
  return result.data;
}

export { newIdempotencyKey as newSubmissionKey } from '@/lib/api/idempotency-key';
