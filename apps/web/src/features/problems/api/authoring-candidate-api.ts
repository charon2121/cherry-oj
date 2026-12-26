import { z } from 'zod';

import type { ProblemAuthoringCandidate } from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';
import { requestJson } from '@/lib/api/api-client';

import { testcaseNamePattern, utf8Size } from '../lib/test-data-draft';

const text = z.string().refine((value) => utf8Size(value) <= authoringLimits.trialBytes);
const candidate = z.object({
  testDataDigest: z.string().regex(/^[a-f0-9]{64}$/),
  names: z
    .array(z.string().regex(testcaseNamePattern))
    .min(1)
    .max(authoringLimits.buildCases)
    .refine((names) => names.length === new Set(names).size),
  ordinal: z.number().int().min(1).max(authoringLimits.buildCases),
  input: text,
  output: text,
}) satisfies z.ZodType<ProblemAuthoringCandidate>;

export async function getAuthoringCandidate(
  problemId: string,
  jobId: string,
  digest: string,
  count: number,
  ordinal: number,
  signal: AbortSignal,
  expectedUserId?: string,
) {
  const query = new URLSearchParams({ testDataDigest: digest, ordinal: String(ordinal) });
  const checked = candidate.refine(
    (data) =>
      data.testDataDigest === digest &&
      data.names.length === count &&
      data.ordinal === ordinal &&
      data.ordinal <= count,
  );
  const path =
    `/api/admin/problems/${encodeURIComponent(problemId)}/authoring/jobs/${encodeURIComponent(jobId)}/candidate?${query}` as const;
  return (
    await requestJson(path, checked, { signal, ...(expectedUserId ? { expectedUserId } : {}) })
  ).data;
}
