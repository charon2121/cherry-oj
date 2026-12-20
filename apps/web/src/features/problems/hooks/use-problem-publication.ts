import { useMutation, useQuery } from '@tanstack/react-query';

import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AdminProblem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { publish, publishCheckOptions, unpublish } from '../api/problems-api';

export function useProblemPublication(
  problem: AdminProblem,
  onVisibilityChanged: () => Promise<void>,
) {
  const expectedUserId = useAdminId();
  const { id: problemId, rowVersion } = problem;
  const check = useQuery({
    ...publishCheckOptions(problem),
    refetchOnMount: 'always',
    refetchInterval: 10_000,
  });
  // 保存后失效的缓存不能证明新数据可作答。定时轮询期间保留仍有效的结果，避免每十秒闪动。
  const isChecking =
    check.isPending ||
    (problem.visibility === 'PUBLIC' &&
      check.fetchStatus !== 'idle' &&
      (check.isStale || check.isError));

  const publishing = useMutation({
    mutationFn: () => publish(expectedUserId, problemId, rowVersion),
    onSuccess: onVisibilityChanged,
    // 最终提交会重查在线节点和限制，返回失败时立即更新修复入口。
    onError: async () => {
      await check.refetch();
    },
  });
  const unpublishing = useMutation({
    mutationFn: () => unpublish(expectedUserId, problemId, rowVersion),
    onSuccess: onVisibilityChanged,
  });
  return {
    check: check.data,
    isChecking,
    isRefreshingCheck: check.isFetching,
    checkError:
      check.isError && !isChecking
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
