import { z } from 'zod';

import type {
  SaveVerificationProgram,
  StartVerificationRun,
  VerificationCounts,
  VerificationKind,
  VerificationOverview,
  VerificationProgram,
  VerificationReport,
  VerificationRun,
} from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';
import {
  driverLimits,
  jobStatusValues,
  verificationKindValues,
  verificationTargetValues,
  verificationVerdictValues,
} from '@/generated/states';
import { requestJson } from '@/lib/api/api-client';
import { withCsrf } from '@/lib/api/csrf';
import { utf8Size } from '@/lib/source-size';

import { testcaseNamePattern } from '../lib/test-data-draft';

const kind = z.enum(verificationKindValues);
const count = z.number().int().min(0).max(driverLimits.checks);
const id = z.string().uuid();
const version = z.number().int().positive();
const source = z
  .string()
  .min(1)
  .refine((s) => utf8Size(s) <= authoringLimits.sourceBytes);
export const verificationCountsSchema = z
  .strictObject({
    total: count,
    executed: count,
    passed: count,
    unconfirmed: count,
    skipped: count,
  })
  .refine(
    (c) => c.passed <= c.executed && c.executed + c.unconfirmed + c.skipped <= c.total,
  ) satisfies z.ZodType<VerificationCounts>;

export const finishedCountsSchema = verificationCountsSchema.refine(
  (c) => c.executed + c.unconfirmed + c.skipped === c.total,
);
const program = z.strictObject({
  kind,
  version,
  source,
  updatedAt: z.iso.datetime(),
}) satisfies z.ZodType<VerificationProgram>;

export function inProgress(run: Pick<VerificationRun, 'status'>) {
  return run.status === 'QUEUED' || run.status === 'RUNNING';
}
const run = z
  .strictObject({
    id,
    kind,
    version: version.nullable(),
    target: z.enum(verificationTargetValues),
    candidateJobId: id.nullable(),
    testDataDigest: z.string().regex(/^[0-9a-f]{64}$/),
    status: z.enum(jobStatusValues),
    counts: verificationCountsSchema,
    stale: z.boolean(),
    reason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .refine(
    (r) =>
      r.counts.total > 0 &&
      r.counts.total <= (r.target === 'EXAMPLES' ? driverLimits.cases : driverLimits.formal) &&
      (r.target === 'CANDIDATE') === (r.candidateJobId !== null) &&
      (inProgress(r)
        ? r.counts.executed === 0 && r.counts.skipped === 0 && r.counts.unconfirmed === 0
        : finishedCountsSchema.safeParse(r.counts).success &&
          (r.status === 'SUCCEEDED') === (r.counts.passed === r.counts.total)),
  ) satisfies z.ZodType<VerificationRun>;

const overview = z
  .strictObject({
    enabled: z.boolean(),
    programs: z.array(program).max(3),
    runs: z.array(run).max(50),
  })
  .refine(
    (v) => new Set(v.programs.map((p) => p.kind)).size === v.programs.length,
  ) satisfies z.ZodType<VerificationOverview>;

export const verificationReportSchema = z
  .strictObject({
    run,
    source,
    points: z
      .array(
        z.strictObject({
          name: z.string().regex(testcaseNamePattern),
          verdict: z.enum(verificationVerdictValues),
          reason: z.string().nullable(),
          expected: z.string().nullable(),
          actual: z.string().nullable(),
          truncated: z.boolean(),
        }),
      )
      .max(driverLimits.formal),
  })
  .refine(({ run: r, points }) => {
    if (inProgress(r)) return points.length === 0;
    const c = r.counts;
    if (!points.length) return r.status !== 'SUCCEEDED' && c.unconfirmed === c.total;
    return (
      points.length === c.total &&
      new Set(points.map((p) => p.name)).size === points.length &&
      points.filter((p) => p.verdict === 'PASSED').length === c.passed &&
      points.filter((p) => p.verdict === 'SKIPPED' || p.verdict === 'COMPILE_ERROR').length ===
        c.skipped &&
      points.filter((p) => p.verdict === 'NODE_ERROR').length === c.unconfirmed
    );
  }) satisfies z.ZodType<VerificationReport>;

const path = (problemId: string) =>
  `/api/admin/problems/${encodeURIComponent(problemId)}/test-data/verification` as const;

export async function getVerification(
  expectedUserId: string,
  problemId: string,
  signal: AbortSignal,
) {
  return (await requestJson(path(problemId), overview, { signal, expectedUserId })).data;
}
export async function getVerificationReport(
  expectedUserId: string,
  problemId: string,
  runId: string,
  signal: AbortSignal,
) {
  return (
    await requestJson(
      `${path(problemId)}/runs/${encodeURIComponent(runId)}`,
      verificationReportSchema.refine((r) => r.run.id === runId),
      { signal, expectedUserId },
    )
  ).data;
}
export function saveVerificationProgram(
  expectedUserId: string,
  problemId: string,
  k: VerificationKind,
  body: SaveVerificationProgram,
) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(
          `${path(problemId)}/programs/${k}`,
          program.refine(
            (p) => p.source === body.source && p.kind === k && p.version >= body.version,
          ),
          {
            method: 'PUT',
            csrfToken,
            expectedUserId,
            body,
          },
        )
      ).data,
  );
}
export function startVerificationRun(
  expectedUserId: string,
  problemId: string,
  body: StartVerificationRun,
) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(
          `${path(problemId)}/runs`,
          run.refine(
            (r) =>
              r.testDataDigest === body.testDataDigest &&
              r.kind === body.kind &&
              r.version === body.version &&
              r.candidateJobId === body.candidateJobId &&
              r.target === (body.candidateJobId ? 'CANDIDATE' : 'CURRENT'),
          ),
          {
            method: 'POST',
            csrfToken,
            expectedUserId,
            body,
          },
        )
      ).data,
  );
}
