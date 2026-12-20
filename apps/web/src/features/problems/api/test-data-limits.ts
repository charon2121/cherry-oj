import { ApiError } from '@/lib/api/api-client';

import type { LimitReview } from '../lib/test-data-limits';

export function testDataConfirmation(
  problemId: string,
  review: LimitReview | undefined,
  baseDigest: string | null | undefined = review?.digest,
) {
  if (!review) return {};
  if (problemId !== review.problemId || baseDigest !== review.digest) {
    throw new ApiError('题目或测试数据已变化，请重新核对运行限制。', { kind: 'contract' });
  }
  return {
    testDataHeaders: {
      'X-Test-Data-Base': review.digest,
      'X-Reuse-Limits': review.direct.map(({ calibrationId }) => calibrationId).join(','),
    },
  };
}
