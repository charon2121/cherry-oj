import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { authKeys } from '@/features/auth/api/session-query';
import { languageIdSchema } from '@/features/languages/language';
import type { AuthSessionData, SubmissionSourceData } from '@/generated/api';
import { ApiError, requestJson } from '@/lib/api/api-client';
import { problemKeywordSchema } from '@/lib/problem-keyword';
import { answerMaxBytes, utf8Size } from '@/lib/source-size';
import { verdictSchema } from '@/lib/verdict-labels';

import { submissionSchema } from './submissions-api';

export { verdictSchema };
const filters = z.object({
  historyPage: z.coerce.number().int().min(1).max(2147483647).optional().catch(undefined),
  historyVerdict: verdictSchema.optional().catch(undefined),
  historyLanguage: languageIdSchema.optional().catch(undefined),
  historyFrom: z.iso.date().optional().catch(undefined),
  historyTo: z.iso.date().optional().catch(undefined),
  historySubmissionId: z.string().uuid().optional().catch(undefined),
});
export const historySearchSchema = filters.extend({
  submissionId: z.string().uuid().optional().catch(undefined),
  tab: z.enum(['statement', 'submissions']).optional().catch(undefined),
  historyOrigin: z.literal('result').optional().catch(undefined),
});
export const personalHistorySearchSchema = filters.extend({
  historyQuery: problemKeywordSchema.optional().catch(undefined),
});
export type HistorySearch = z.infer<typeof personalHistorySearchSchema>;
export const historyKeys = {
  all: (userId: string, problemId?: string) =>
    ['submission-history', userId, problemId ?? 'ALL'] as const,
};
export const sourceSchema = z.object({
  submissionId: z.string().uuid(),
  problemId: z.string().uuid(),
  languageId: languageIdSchema,
  source: z
    .string()
    .max(answerMaxBytes)
    .refine((source) => utf8Size(source) <= answerMaxBytes),
}) satisfies z.ZodType<SubmissionSourceData>;

export function isPrivateAccessError(error: unknown) {
  return (
    error instanceof ApiError &&
    ([401, 403, 404].includes(error.status ?? 0) || error.code === 'SESSION_CHANGED')
  );
}

// The server checks the expected account; also reject a response if the UI identity changed in flight.
export async function withHistoryIdentity<T>(
  client: QueryClient,
  userId: string,
  read: () => Promise<T>,
) {
  const check = () => {
    const session = client.getQueryData<AuthSessionData>(authKeys.session());
    if (
      !session?.authenticated ||
      session.user.id !== userId ||
      session.user.status !== 'ACTIVE' ||
      session.user.passwordChangeRequired
    ) {
      throw new ApiError('登录状态已变化，请重新打开提交记录。', {
        kind: 'aborted',
        code: 'SESSION_CHANGED',
      });
    }
  };
  check();
  try {
    const value = await read();
    check();
    return value;
  } catch (error) {
    if (isPrivateAccessError(error) && !(error instanceof ApiError && error.status === 404)) {
      void client.invalidateQueries({ queryKey: authKeys.session() });
    }
    throw error;
  }
}

// 日期按浏览器本地日历解释。结束日的下一次午夜不一定相隔 24 小时。
function midnight(day: string, next = false) {
  // 在本地转换前做日历加法。午夜跳到 01:00 时不能把这一小时带到次日。
  const calendar = new Date(day + 'T00:00:00Z');
  if (next) calendar.setUTCDate(calendar.getUTCDate() + 1);
  return new Date(calendar.toISOString().slice(0, -1)).toISOString();
}
export function historyParams(problemId: string | undefined, search: HistorySearch) {
  const params = new URLSearchParams(problemId === undefined ? { scope: 'ALL' } : { problemId });
  params.set('page', String(search.historyPage ?? 1));
  params.set('size', '20');
  if (search.historyVerdict) params.set('verdict', search.historyVerdict);
  if (search.historyLanguage) params.set('languageId', search.historyLanguage);
  if (search.historyQuery) params.set('q', search.historyQuery);
  if (search.historyFrom) params.set('createdFrom', midnight(search.historyFrom));
  if (search.historyTo) params.set('createdBefore', midnight(search.historyTo, true));
  return params;
}

export async function listProblemSubmissions(
  userId: string,
  problemId: string | undefined,
  search: HistorySearch,
  signal: AbortSignal,
) {
  const params = historyParams(problemId, search);
  const result = await requestJson(
    `/api/submissions?${params}`,
    z.array(submissionSchema).max(20),
    { signal, expectedUserId: userId },
  );
  const pagination = result.meta.pagination;
  if (
    !pagination ||
    pagination.kind !== 'page' ||
    pagination.page !== (search.historyPage ?? 1) ||
    pagination.size !== 20 ||
    result.data.some(
      (row) =>
        (problemId !== undefined && row.problemId !== problemId) ||
        (search.historyLanguage && row.languageId !== search.historyLanguage) ||
        (search.historyVerdict && row.verdict !== search.historyVerdict),
    )
  ) {
    throw new ApiError('提交记录响应不符合查询条件。', { kind: 'contract' });
  }
  return { items: result.data, pagination };
}

export async function getHistorySource(
  userId: string,
  problemId: string,
  id: string,
  signal: AbortSignal,
) {
  const { data } = await requestJson(
    `/api/submissions/${encodeURIComponent(id)}/source`,
    sourceSchema,
    { signal, expectedUserId: userId },
  );
  if (data.submissionId !== id || data.problemId !== problemId) {
    throw new ApiError('该提交不属于当前题目，请返回本题提交记录。', {
      kind: 'contract',
      status: 404,
    });
  }
  return data;
}
