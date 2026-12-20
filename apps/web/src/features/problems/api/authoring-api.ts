import { z } from 'zod';

import type {
  AnswerPlan,
  ProblemAuthoringApplyRequest,
  ProblemAuthoringProposalRequest,
} from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';
import { requestJson } from '@/lib/api/api-client';
import { withCsrf } from '@/lib/api/csrf';
import { utf8Size } from '@/lib/source-size';

import { testDataSchema } from './problems-api';

const id = z.string().uuid();
const languageId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const caseName = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const source = z
  .string()
  .min(1)
  .refine((value) => utf8Size(value) <= authoringLimits.sourceBytes);
const trialText = z.string().refine((value) => utf8Size(value) <= authoringLimits.trialBytes);
const limits = z.strictObject({
  cpuNs: z.number().int().min(1).max(authoringLimits.cpuNs),
  clockNs: z.number().int().min(1).max(authoringLimits.clockNs),
  memoryBytes: z.number().int().min(1).max(authoringLimits.memoryBytes),
});

// 编辑器允许空源码和未完成的测试点。提交及服务端响应仍使用完整约束。
function planSchema(mode: 'editing' | 'materials' | 'build') {
  const editing = mode === 'editing';
  const sourceField = editing
    ? z.string()
    : mode === 'materials'
      ? source.or(z.literal(''))
      : source;
  const nameField = editing ? z.string() : caseName;
  return z.strictObject({
    generatorSource: sourceField,
    validatorSource: sourceField,
    oracleSource: sourceField,
    answerLanguageId: editing ? languageId.or(z.literal('')) : languageId,
    cases: z
      .array(
        z.strictObject({
          name: nameField,
          generatorInput: editing ? z.string() : trialText,
          oracle: z.boolean(),
          expectedOutput: (editing
            ? z.string()
            : mode === 'materials'
              ? trialText
              : trialText.min(1)
          ).optional(),
          sampleOrdinal: z.number().int().min(1).max(100).optional(),
        }),
      )
      .min(mode === 'build' ? 1 : 0)
      .max(authoringLimits.buildCases),
    languages: z
      .array(
        z.strictObject({
          languageId,
          limits: editing
            ? z.strictObject({ cpuNs: z.number(), clockNs: z.number(), memoryBytes: z.number() })
            : limits,
          referenceSource: sourceField,
          wrongSolutions: z
            .array(
              z.strictObject({
                source: sourceField,
                witnessCaseName: mode === 'materials' ? z.string() : nameField,
              }),
            )
            .min(1)
            .max(authoringLimits.wrongSolutions),
        }),
      )
      .min(1)
      .max(authoringLimits.buildLanguages),
  });
}

export const authoringPlanSchema = planSchema('build');
export const editablePlanSchema = planSchema('editing');
export const materialPlanSchema = planSchema('materials');

const stage = z.enum([
  'INPUT',
  'GENERATOR',
  'VALIDATOR',
  'ANSWERS',
  'ORACLE',
  'LANGUAGES',
  'EXPORT',
]);
const summary = z.object({
  id,
  kind: z.enum(['BUILD', 'PROPOSAL']),
  mode: z.literal('ANSWERS_ONLY').optional(),
  status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED']),
  stage: stage.or(z.enum(['QUEUED', 'MODEL', 'COMPLETE'])),
  rowVersion: z.number().int(),
  attempt: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
  appliedAt: z.string().nullable(),
});

const proposal = z.object({
  title: z.string(),
  statementMarkdown: z.string(),
  inputDescriptionMarkdown: z.string(),
  outputDescriptionMarkdown: z.string(),
  constraintsMarkdown: z.string(),
  samples: z
    .array(
      z.object({
        ordinal: z.number().int(),
        input: z.string(),
        output: z.string(),
        explanationMarkdown: z.string().nullable(),
      }),
    )
    .min(1),
  languages: z
    .array(
      z.object({ id: languageId, starterCode: z.string(), judgeTemplate: z.string().nullable() }),
    )
    .min(1),
  input: authoringPlanSchema,
});

export const authoringDetailSchema = z.object({
  job: summary,
  buildResult: z
    .object({
      schemaVersion: z.literal(1),
      mode: z.literal('ANSWERS_ONLY').optional(),
      status: z.enum(['SUCCEEDED', 'FAILED']),
      stage,
      testDataDigest: digest.optional(),
      testcaseCount: z.number().int().optional(),
      languages: z.array(
        z.object({
          languageId,
          status: z.enum(['PASSED', 'FAILED', 'NOT_RUN']),
          verdict: z.string().optional(),
          starterVerdict: z.string().optional(),
          toolchainDigest: digest.optional(),
          maxCpuNs: z.number().int().optional(),
          maxMemoryBytes: z.number().int().optional(),
          detail: z.string().optional(),
        }),
      ),
      detail: z.string().optional(),
    })
    .nullable(),
  proposal: proposal.nullable(),
  errorCode: z
    .enum([
      'AUTHORING_RUNNER_UNAVAILABLE',
      'AUTHORING_BUILD_FAILED',
      'AUTHORING_MODEL_UNAVAILABLE',
      'AUTHORING_MODEL_INVALID_RESULT',
      'AUTHORING_TIMEOUT',
      'AUTHORING_INTERRUPTED',
    ])
    .nullable(),
  reportAvailable: z.boolean(),
  appliedTestDataDigest: digest.optional(),
});

export type AuthoringPlan = z.infer<typeof authoringPlanSchema>;
export type AuthoringProposal = z.infer<typeof proposal>;
export type AuthoringJob = z.infer<typeof summary>;
export type AuthoringJobDetail = z.infer<typeof authoringDetailSchema>;
export type CreateAuthoringJob =
  | ProblemAuthoringProposalRequest
  | {
      kind: 'BUILD';
      rowVersion: number;
      input: AuthoringPlan | AnswerPlan;
    };

const jobsPath = (problemId: string) =>
  `/api/admin/problems/${encodeURIComponent(problemId)}/authoring/jobs` as const;
const jobPath = (problemId: string, jobId: string) =>
  `${jobsPath(problemId)}/${encodeURIComponent(jobId)}` as const;
export const authoringReportPath = (problemId: string, jobId: string) =>
  `${jobPath(problemId, jobId)}/report`;

const authoringListSchema = z.object({
  items: z.array(summary),
  capabilities: z.object({ build: z.boolean(), ai: z.boolean() }).optional(),
});
export type AuthoringJobList = z.infer<typeof authoringListSchema>;

export async function listAuthoringJobs(problemId: string, signal: AbortSignal) {
  return (await requestJson(jobsPath(problemId), authoringListSchema, { signal })).data;
}

export async function getAuthoringJob(problemId: string, jobId: string, signal: AbortSignal) {
  return (await requestJson(jobPath(problemId, jobId), authoringDetailSchema, { signal })).data;
}

export function createAuthoringJob(
  expectedUserId: string,
  problemId: string,
  body: CreateAuthoringJob,
) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(jobsPath(problemId), authoringDetailSchema, {
          method: 'POST',
          body,
          expectedUserId,
          csrfToken,
        })
      ).data,
  );
}

export function changeAuthoringJob(
  expectedUserId: string,
  problemId: string,
  jobId: string,
  action: 'retry' | 'cancel',
) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(`${jobPath(problemId, jobId)}/${action}`, authoringDetailSchema, {
          method: 'POST',
          expectedUserId,
          csrfToken,
        })
      ).data,
  );
}

export function applyAuthoringBuild(
  expectedUserId: string,
  problemId: string,
  jobId: string,
  body: ProblemAuthoringApplyRequest,
) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(`${jobPath(problemId, jobId)}/apply`, testDataSchema, {
          method: 'POST',
          body,
          expectedUserId,
          csrfToken,
        })
      ).data,
  );
}
