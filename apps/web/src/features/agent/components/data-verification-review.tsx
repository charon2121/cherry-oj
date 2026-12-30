import { Typography } from '@heroui/react';
import { z } from 'zod';

import {
  verificationLabels,
  verificationTargets,
} from '@/features/problems/components/verification-report';
import { maxTestcases, testcaseNamePattern } from '@/features/problems/lib/test-data-draft';
import type { AgentTestDataVerifyArguments } from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';
import { driverLimits, verificationKindValues, verificationTargetValues } from '@/generated/states';
import { utf8Size } from '@/lib/source-size';

import { dataVerificationSchema } from '../api/schemas';
import { ExampleCases } from './driver-review';
import { DataVersions, Program } from './operation-fields';
import { VerificationSummary } from './verification-summary';

const kind = z.enum(verificationKindValues);
const version = z.int().positive().nullable();
const side = z.string().refine((s) => utf8Size(s) <= driverLimits.caseBytes);
const requestSchema = z
  .strictObject({
    problemId: z.uuid(),
    kind,
    version,
    source: z
      .string()
      .refine((s) => !!s.trim() && !s.includes('\0') && utf8Size(s) <= authoringLimits.sourceBytes)
      .nullable(),
    candidateJobId: z.uuid().nullable(),
    names: z.array(z.string().regex(testcaseNamePattern)).max(maxTestcases),
    cases: z
      .array(z.strictObject({ input: side, expected: side }))
      .min(1)
      .max(driverLimits.cases)
      .nullable(),
  })
  .refine(
    (r) =>
      (r.version === null) !== (r.source === null) &&
      (!r.cases || (!r.names.length && !r.candidateJobId)) &&
      new Set(r.names).size === r.names.length,
  ) satisfies z.ZodType<AgentTestDataVerifyArguments>;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const basis = z.strictObject({
  kind,
  version,
  target: z.enum(verificationTargetValues),
  total: z.int().positive().max(maxTestcases),
  testDataDigest: digest,
  rowVersion: z.int().nonnegative(),
  fingerprint: digest,
});

export function dataVerificationReview(problemId: string | null, args: unknown, baseline: unknown) {
  const request = requestSchema.safeParse(args).data;
  const before = basis.safeParse(baseline).data;
  if (
    !request ||
    !before ||
    request.problemId !== problemId ||
    request.kind !== before.kind ||
    request.version !== before.version
  )
    return;
  const target = request.cases ? 'EXAMPLES' : request.candidateJobId ? 'CANDIDATE' : 'CURRENT';
  if (
    before.target !== target ||
    (request.cases?.length || request.names.length || before.total) !== before.total
  )
    return;
  return { request, before };
}

export function DataVerificationReview({
  plan,
  result,
  jobId,
}: {
  plan: NonNullable<ReturnType<typeof dataVerificationReview>>;
  result: unknown;
  jobId: string | null;
}) {
  const { request, before } = plan;
  const outcome = dataVerificationSchema.safeParse(result).data;
  const proof =
    outcome &&
    outcome.runId === jobId &&
    outcome.target === before.target &&
    outcome.kind === before.kind &&
    outcome.counts.total === before.total
      ? outcome
      : null;
  return (
    <>
      {proof ? (
        <VerificationSummary key={proof.runId} problemId={request.problemId} result={proof} />
      ) : (
        <Typography type="h6">
          {verificationTargets[before.target]} · {verificationLabels[before.kind]} · {before.total}{' '}
          组
        </Typography>
      )}
      {request.names.length > 0 && (
        <p className="text-sm wrap-anywhere">{request.names.join('、')}</p>
      )}
      {request.source ? (
        <Program title="本次 C++ 验证程序" source={request.source} />
      ) : (
        <p className="text-sm">使用题目已保存的 C++ 程序 v{request.version}</p>
      )}
      {request.cases && <ExampleCases cases={request.cases} />}
      <DataVersions
        values={{
          problemId: request.problemId,
          rowVersion: before.rowVersion,
          ...(request.candidateJobId && { jobId: request.candidateJobId }),
          testDataDigest: before.testDataDigest,
          verificationDigest: before.fingerprint,
          ...(jobId && { verificationRun: jobId }),
        }}
      />
    </>
  );
}
