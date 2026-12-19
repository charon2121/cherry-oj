import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { getAuthoringCandidate } from '../api/authoring-candidate-api';
import { problemKeys } from '../api/problems-api';

export function useAuthoringCandidate(
  problemId: string,
  jobId: string,
  digest: string,
  count: number,
  enabled: boolean,
) {
  // 切换时仅保留主名供继续导航。旧输入、输出不作为下一组的加载占位。
  const key = [problemId, jobId, digest].join(':');
  const [selection, setSelection] = useState<{ key: string; ordinal: number; names: string[] }>();
  if (selection && selection.key !== key) setSelection(undefined);
  const ordinal = selection?.ordinal ?? 1;
  const query = useQuery({
    queryKey: [
      ...problemKeys.adminProblem(problemId),
      'authoring',
      jobId,
      'candidate',
      enabled ? digest : null,
      ordinal,
    ],
    queryFn: ({ signal }) =>
      getAuthoringCandidate(problemId, jobId, digest, count, ordinal, signal),
    enabled,
    gcTime: 0,
    retry: false,
  });
  const pair = enabled && query.isSuccess && !query.isFetching ? query.data : undefined;
  const names = pair?.names ?? selection?.names;
  return {
    names,
    ordinal,
    pair,
    error: query.error,
    retry: query.refetch,
    select: (next: number) => {
      if (names && next > 0 && next <= names.length) setSelection({ key, ordinal: next, names });
    },
  };
}
