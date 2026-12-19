import { useMutation, useQuery } from '@tanstack/react-query';

import type { AdminProblem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { publish, publishCheckOptions, unpublish } from '../api/problems-api';

export function useProblemPublication(
  problem: AdminProblem,
  onVisibilityChanged: () => Promise<void>,
) {
  const { id: problemId, rowVersion } = problem;
  const check = useQuery({
    ...publishCheckOptions(problem),
    refetchOnMount: 'always',
    refetchInterval: 10_000,
  });

  const publishing = useMutation({
    mutationFn: () => publish(problemId, rowVersion),
    onSuccess: onVisibilityChanged,
    // 最终提交会重查在线节点和限制，返回失败时立即更新修复入口。
    onError: async () => {
      await check.refetch();
    },
  });
  const unpublishing = useMutation({
    mutationFn: () => unpublish(problemId, rowVersion),
    onSuccess: onVisibilityChanged,
  });
  return {
    check: check.data,
    isChecking: check.isPending,
    isRefreshingCheck: check.isFetching,
    checkError: check.isError
      ? apiErrorMessage(check.error, '公开检查失败，请刷新题目状态。')
      : undefined,
    refreshCheck: () => void check.refetch(),
    justPublished:
      publishing.isSuccess &&
      publishing.data.rowVersion === rowVersion &&
      publishing.submittedAt > unpublishing.submittedAt,
    isChangingVisibility: publishing.isPending || unpublishing.isPending,
    actionError: publishing.isError
      ? apiErrorMessage(publishing.error, '公开失败，请重新检查题目状态。')
      : undefined,
    publish: () => publishing.mutate(),
    unpublish: () => unpublishing.mutateAsync(),
  };
}
