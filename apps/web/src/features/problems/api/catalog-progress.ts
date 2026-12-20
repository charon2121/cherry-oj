import { queryOptions, skipToken } from '@tanstack/react-query';
import { z } from 'zod';

import { withHistoryIdentity } from '@/features/submissions/submission-history-api';
import type { ProblemProgressData } from '@/generated/api';
import { progressStatusValues } from '@/generated/states';
import { ApiError, requestJson } from '@/lib/api/api-client';

const maxBatchSize = 100;
const progressSchema = z.object({
  items: z
    .array(
      z.object({
        problemId: z.string().uuid(),
        status: z.enum(progressStatusValues),
      }),
    )
    .min(1)
    .max(maxBatchSize),
}) satisfies z.ZodType<ProblemProgressData>;

export const catalogProgressKeys = {
  all: (userId: string | undefined) => ['submission-progress', userId] as const,
  batch: (userId: string | undefined, ids: readonly string[]) =>
    [...catalogProgressKeys.all(userId), ids] as const,
};

async function loadProgress(userId: string, ids: readonly string[], signal: AbortSignal) {
  if (ids.length > maxBatchSize) {
    throw new ApiError('题目数量超出单批限制。', { kind: 'contract' });
  }
  const params = new URLSearchParams();
  for (const id of ids) params.append('problemId', id);
  const { data } = await requestJson(`/api/submissions/progress?${params}`, progressSchema, {
    signal,
    expectedUserId: userId,
  });
  // 服务端按请求顺序返回。缺项和错位都不能被当作“未作答”。
  if (data.items.length !== ids.length || data.items.some((item, i) => item.problemId !== ids[i])) {
    throw new ApiError('作答进度与当前题目不匹配。', { kind: 'contract' });
  }
  return new Map(data.items.map((item) => [item.problemId, item.status]));
}

/** 个人进度不进入公开题库缓存。退出账号或离开题库后不复用上次的状态。 */
export function catalogProgressQuery(userId: string | undefined, problemIds: readonly string[]) {
  const ids = [...new Set(problemIds)];
  return queryOptions({
    queryKey: catalogProgressKeys.batch(userId, ids),
    queryFn:
      userId && ids.length
        ? ({ client, signal }) =>
            withHistoryIdentity(client, userId, () => loadProgress(userId, ids, signal))
        : skipToken,
    staleTime: 0,
    gcTime: 0,
  });
}
