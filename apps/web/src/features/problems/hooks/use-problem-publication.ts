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
  });
  const unpublishing = useMutation({
    mutationFn: () => unpublish(problemId, rowVersion),
    onSuccess: onVisibilityChanged,
  });
  const nodeUnavailable = check.data?.checks.find(
    (item) => item.code === 'ONLINE_JUDGE_NODE' && !item.passed,
  );
  const calibrationReady = Boolean(
    check.data?.checks.some((item) => item.code === 'CALIBRATION' && item.passed),
  );

  return {
    check: check.data,
    isChecking: check.isPending,
    isRefreshingCheck: check.isFetching,
    checkError: check.isError
      ? apiErrorMessage(check.error, '公开检查失败，请刷新题目状态。')
      : undefined,
    refreshCheck: () => void check.refetch(),
    nodeUnavailable,
    calibrationReady,
    justPublished:
      publishing.isSuccess &&
      publishing.data.rowVersion === rowVersion &&
      publishing.submittedAt > unpublishing.submittedAt,
    isChangingVisibility: publishing.isPending || unpublishing.isPending,
    actionError: publishing.isError
      ? apiErrorMessage(publishing.error, '公开失败，请重新检查题目状态。')
      : undefined,
    publish: (onSuccess: () => void) => publishing.mutate(undefined, { onSuccess }),
    unpublish: () => unpublishing.mutateAsync(),
  };
}
