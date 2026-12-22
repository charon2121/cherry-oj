import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';

import { languageIdSchema } from '@/features/languages/language';
import type {
  AdminProblem,
  AdminProblemSummary,
  CalibrateProblemRequestWritable,
  CreateProblemRequest,
  LanguageCalibration,
  ProblemCodeMode,
  ProblemDetail,
  ProblemDifficulty,
  ProblemSort,
  ProblemStatus,
  ProblemSummary,
  ProblemVisibility,
  PublishCheck,
  ReplaceProblemLanguagesRequest,
  RevokeProblemCalibrationOverrideData,
  SetProblemLimitsRequest,
  TestData,
  UpdateProblemRequest,
} from '@/generated/api';
import { problemTextLimits } from '@/generated/problem-text-limits';
import {
  calibrationKindValues,
  calibrationStatusValues,
  codeModeValues,
  difficultyValues,
  limitMethodValues,
  limitSourceValues,
  limitUnavailableValues,
  problemStatusValues,
  publishCheckCodeValues,
  visibilityValues,
} from '@/generated/states';
import { requestJson, requestMultipart, requestVoid } from '@/lib/api/api-client';
import { withCsrf } from '@/lib/api/csrf';
import { fitsCodePoints, prefixMaxBytes, programMaxBytes, utf8Size } from '@/lib/source-size';
import { verdictSchema } from '@/lib/verdict-labels';

import type { AdminProblemSearch } from '../lib/admin-problem-search';
import { sampleFits, sectionLabels, type StatementKey } from '../lib/statement-sections';
import type { LimitReview } from '../lib/test-data-limits';
import { testDataConfirmation } from './test-data-limits';

const id = z.string().uuid();
const date = z.string().min(1);
const sampleSchema = z
  .object({
    ordinal: z.number().int().min(1),
    input: z.string(),
    output: z.string(),
    explanationMarkdown: z.string().nullable(),
  })
  .strip();
const languageSummarySchema = z.object({ id: languageIdSchema, displayName: z.string() }).strip();
const difficulty = z.enum(difficultyValues);
const problemSummarySchema = z
  .object({
    problemId: id,
    slug: z.string(),
    title: z.string(),
    difficulty,
    tags: z.array(z.string()),
    codeMode: z.enum(codeModeValues),
    allowedLanguages: z.array(languageSummarySchema),
  })
  .strip() satisfies z.ZodType<ProblemSummary>;
const problemDetailSchema = z
  .object({
    problemId: id,
    slug: z.string(),
    codeMode: z.enum(codeModeValues),
    title: z.string(),
    difficulty,
    tags: z.array(z.string()),
    statementMarkdown: z.string(),
    inputDescriptionMarkdown: z.string(),
    outputDescriptionMarkdown: z.string(),
    constraintsMarkdown: z.string().nullable(),
    hintMarkdown: z.string().nullable(),
    samples: z.array(sampleSchema),
    allowedLanguages: z.array(languageSummarySchema.extend({ starterCode: z.string() }).strip()),
  })
  .strip() satisfies z.ZodType<ProblemDetail>;
export const testDataSchema = z
  .object({
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    testcaseCount: z.number().int(),
    totalBytes: z.number().int(),
    updatedAt: date,
    manifest: z
      .object({
        testcaseCount: z.number().int(),
        totalBytes: z.number().int(),
        files: z.array(
          z.object({ name: z.string(), sizeBytes: z.number().int(), sha256: z.string() }).loose(),
        ),
      })
      .loose(),
  })
  .loose() satisfies z.ZodType<TestData>;
const adminSummarySchema = z
  .object({
    id,
    slug: z.string(),
    title: z.string(),
    visibility: z.enum(visibilityValues),
    status: z.enum(problemStatusValues),
    difficulty,
    hasTestData: z.boolean(),
    updatedAt: date,
    publishedAt: date.nullable(),
    rowVersion: z.number().int(),
  })
  .loose() satisfies z.ZodType<AdminProblemSummary>;
/** 题目只有一份内容：管理端模型就是题目本身，没有草稿或版本。 */
const adminProblemSchema = z
  .object({
    id,
    slug: z.string(),
    visibility: z.enum(visibilityValues),
    status: z.enum(problemStatusValues),
    codeMode: z.enum(codeModeValues),
    title: z.string(),
    statementMarkdown: z.string(),
    inputDescriptionMarkdown: z.string(),
    outputDescriptionMarkdown: z.string(),
    constraintsMarkdown: z.string().nullable(),
    hintMarkdown: z.string().nullable(),
    difficulty,
    tags: z.array(z.string()),
    samples: z.array(sampleSchema),
    allowedLanguages: z
      .array(
        z
          .object({
            id: languageIdSchema,
            displayName: z.string().min(1),
            starterCode: z.string(),
            // CORE 的驱动代码，只在管理端返回；ACM 或尚未填写时为 null。
            judgeTemplate: z
              .string()
              .refine((value) => utf8Size(value) <= programMaxBytes)
              .nullish()
              .transform((value) => value ?? null),
            // 该语言所有 CORE 题共用的前缀，只读；ACM 为 null。
            solutionPrefix: z
              .string()
              .refine((value) => utf8Size(value) <= prefixMaxBytes)
              .nullish()
              .transform((value) => value ?? null),
          })
          .loose(),
      )
      .min(1)
      .max(32),
    testData: testDataSchema.nullable(),
    createdAt: date,
    updatedAt: date,
    publishedAt: date.nullable(),
    rowVersion: z.number().int(),
  })
  .loose() satisfies z.ZodType<AdminProblem>;
const calibrationSchema = z
  .object({
    id,
    problemId: id,
    languageId: languageIdSchema,
    kind: z.enum(calibrationKindValues),
    status: z.enum(calibrationStatusValues),
    cpuNs: z.number().int().nullable(),
    memoryBytes: z.number().int().nullable(),
    clockNs: z.number().int().nullable(),
    testDataDigest: z.string(),
    benchmarkSummary: z
      .object({
        sourceSha256: z.string(),
        verdict: verdictSchema,
        maxCpuNs: z.number().int().nullable(),
        maxMemoryBytes: z.number().int().nullable(),
        maxClockNs: z.number().int().nullable(),
      })
      .loose()
      .nullable(),
    errorMessage: z.string().nullable(),
    createdAt: date,
    updatedAt: date,
    rowVersion: z.number().int(),
  })
  .loose() satisfies z.ZodType<LanguageCalibration>;
const publishCheckSchema = z
  .object({
    ready: z.boolean(),
    languages: z
      .array(
        z
          .object({
            languageId: languageIdSchema,
            ready: z.boolean(),
            checks: z.array(
              z
                .object({
                  code: z.enum(publishCheckCodeValues),
                  passed: z.boolean(),
                  message: z.string(),
                })
                .strip(),
            ),
          })
          .strip(),
      )
      .optional(),
    checks: z.array(
      z
        .object({ code: z.enum(publishCheckCodeValues), passed: z.boolean(), message: z.string() })
        .loose(),
    ),
  })
  .loose();

export type ProblemSearch = {
  q?: string | undefined;
  difficulty?: ProblemDifficulty | undefined;
  tag?: string[] | undefined;
  codeMode?: ProblemCodeMode | undefined;
  language?: string | undefined;
  sort: ProblemSort;
  cursor?: string | undefined;
  size: number;
};

export const problemKeys = {
  all: ['problems'] as const,
  publicList: (search: ProblemSearch) => [...problemKeys.all, 'public-list', search] as const,
  readyLanguages: (slug: string) => [...problemKeys.all, 'ready-languages', slug] as const,
  limits: (id: string) => [...problemKeys.admin, id, 'limits'] as const,
  detail: (slug: string) => [...problemKeys.all, 'detail', slug] as const,
  admin: ['admin-problems'] as const,
  adminList: (
    q: string,
    status: ProblemStatus | 'ALL',
    page: number,
    visibility?: ProblemVisibility,
  ) => [...problemKeys.admin, 'list', q, status, page, visibility] as const,
  adminProblem: (id: string) => [...problemKeys.admin, id] as const,
  testData: (problemId: string) => [...problemKeys.admin, problemId, 'test-data'] as const,
  publishCheck: (problemId: string) => [...problemKeys.admin, problemId, 'publish-check'] as const,
};

function query(search: Record<string, string | number | string[] | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.toString();
}

export async function listProblems(
  search: ProblemSearch & { problemId?: string },
  signal?: AbortSignal,
) {
  const response = await requestJson(
    `/api/problems?${query(search)}`,
    z.object({ items: z.array(problemSummarySchema) }).loose(),
    { ...(signal === undefined ? {} : { signal }) },
  );
  if (response.meta.pagination?.kind !== 'cursor') throw new Error('题库响应缺少游标分页。');
  return { items: response.data.items, pagination: response.meta.pagination };
}
export async function getProblem(slug: string, signal?: AbortSignal) {
  return (
    await requestJson(`/api/problems/${slug}`, problemDetailSchema, {
      ...(signal === undefined ? {} : { signal }),
    })
  ).data;
}
export function problemQuery(slug: string) {
  return queryOptions({
    queryKey: problemKeys.detail(slug),
    queryFn: ({ signal }) => getProblem(slug, signal),
  });
}
export async function listAdminProblems(
  q: string,
  status: ProblemStatus | 'ALL',
  page: number,
  signal?: AbortSignal,
  visibility?: ProblemVisibility,
) {
  const apiStatus = status === 'ALL' ? undefined : status;
  const response = await requestJson(
    `/api/admin/problems?${query({ q, status: apiStatus, visibility, page, size: 20 })}`,
    z.object({ items: z.array(adminSummarySchema) }).loose(),
    { ...(signal === undefined ? {} : { signal }) },
  );
  if (response.meta.pagination?.kind !== 'page') throw new Error('管理列表缺少分页。');
  return { items: response.data.items, pagination: response.meta.pagination };
}

export function adminProblemListQuery({ q, status, page, visibility }: AdminProblemSearch) {
  return queryOptions({
    queryKey: problemKeys.adminList(q, status, page, visibility),
    queryFn: ({ signal }) => listAdminProblems(q, status, page, signal, visibility),
  });
}

export async function createProblem(expectedUserId: string, request: CreateProblemRequest) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson('/api/admin/problems', adminProblemSchema, {
          method: 'POST',
          body: request,
          expectedUserId,
          csrfToken,
        })
      ).data,
  );
}
export async function getAdminProblem(problemId: string, signal?: AbortSignal) {
  return (
    await requestJson(`/api/admin/problems/${problemId}`, adminProblemSchema, {
      ...(signal === undefined ? {} : { signal }),
    })
  ).data;
}
function checkLanguageSource(starterCode: string, driver: string | null | undefined, name = '') {
  if (!fitsCodePoints(starterCode, problemTextLimits.starterCodePoints))
    throw new Error(`${name}初始代码超过 ${problemTextLimits.starterCodePoints} 个字符。`);
  if (driver && utf8Size(driver) > programMaxBytes) throw new Error(`${name}驱动代码超过 1 MiB。`);
}

export async function updateProblem(
  expectedUserId: string,
  problemId: string,
  request: UpdateProblemRequest,
) {
  checkLanguageSource(request.starterCode, request.judgeTemplate);
  for (const key of Object.keys(sectionLabels) as StatementKey[]) {
    const text = request[key];
    // 每个 UTF-16 单元最多编码为三个字节。短题面无需反复编码。
    if (
      text &&
      text.length * 3 > problemTextLimits.markdownBytes &&
      utf8Size(text) > problemTextLimits.markdownBytes
    )
      throw new Error(`${sectionLabels[key]}超过 ${problemTextLimits.markdownBytes} 字节。`);
  }
  for (const sample of request.samples) {
    if (!sampleFits(sample))
      throw new Error(
        `样例 ${sample.ordinal} 的输入、输出或解释超过 ${problemTextLimits.sampleCodePoints} 个字符。`,
      );
  }
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(`/api/admin/problems/${problemId}`, adminProblemSchema, {
          method: 'PATCH',
          body: request,
          expectedUserId,
          csrfToken,
        })
      ).data,
  );
}
function problemRequest<T>(
  expectedUserId: string,
  problemId: string,
  path: string,
  schema: z.ZodType<T>,
  method: 'POST' | 'PUT',
  payload: object,
) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(`/api/admin/problems/${problemId}${path}`, schema, {
          method,
          body: payload,
          expectedUserId,
          csrfToken,
        })
      ).data,
  );
}
export async function replaceTestData(
  expectedUserId: string,
  problemId: string,
  file: File,
  baseDigest: string | null,
  signal?: AbortSignal,
  review?: LimitReview,
) {
  const form = new FormData();
  form.set('file', file, file.name);
  const confirmation = review
    ? testDataConfirmation(problemId, review, baseDigest)
    : { testDataHeaders: { 'X-Test-Data-Base': baseDigest ?? 'NONE' } };
  return withCsrf(
    async (csrfToken) =>
      (
        await requestMultipart(`/api/admin/problems/${problemId}/test-data`, form, testDataSchema, {
          ...confirmation,
          method: 'PUT',
          expectedUserId,
          csrfToken,
          ...(signal === undefined ? {} : { signal }),
        })
      ).data,
  );
}
export function setProblemLimits(
  expectedUserId: string,
  problemId: string,
  request: SetProblemLimitsRequest,
) {
  return withCsrf((csrfToken) =>
    requestVoid(`/api/admin/problems/${encodeURIComponent(problemId)}/limits`, {
      method: 'PUT',
      expectedUserId,
      csrfToken,
      body: request,
    }),
  );
}

export function revokeCalibrationOverride(
  expectedUserId: string,
  { problemId, languageId }: RevokeProblemCalibrationOverrideData['path'],
  precondition: RevokeProblemCalibrationOverrideData['query'],
) {
  const query = new URLSearchParams(precondition);
  return withCsrf((csrfToken) =>
    requestVoid(
      `/api/admin/problems/${encodeURIComponent(problemId)}/calibration/overrides/${encodeURIComponent(languageId)}?${query}`,
      { method: 'DELETE', expectedUserId, csrfToken },
    ),
  );
}

export async function calibrate(
  expectedUserId: string,
  problemId: string,
  request: CalibrateProblemRequestWritable,
) {
  return problemRequest(
    expectedUserId,
    problemId,
    '/calibration',
    calibrationSchema,
    'POST',
    request,
  );
}
// 同一版题目的列表与工作台共用结果。标定、节点变化不会更新题目时间。
export function publishCheckOptions({ id, updatedAt }: Pick<AdminProblem, 'id' | 'updatedAt'>) {
  return queryOptions({
    queryKey: [...problemKeys.publishCheck(id), updatedAt] as const,
    queryFn: ({ signal }) => getPublishCheck(id, signal),
    retry: false,
  });
}
export async function getPublishCheck(problemId: string, signal?: AbortSignal) {
  return (
    await requestJson(`/api/admin/problems/${problemId}/publish-check`, publishCheckSchema, {
      ...(signal === undefined ? {} : { signal }),
    })
  ).data as PublishCheck;
}
export async function publish(expectedUserId: string, problemId: string, rowVersion: number) {
  return problemRequest(expectedUserId, problemId, '/publish', adminProblemSchema, 'POST', {
    rowVersion,
  });
}
export async function unpublish(expectedUserId: string, problemId: string, rowVersion: number) {
  return problemRequest(expectedUserId, problemId, '/unpublish', adminProblemSchema, 'POST', {
    rowVersion,
  });
}
export async function archiveProblem(
  expectedUserId: string,
  problemId: string,
  rowVersion: number,
) {
  return problemRequest(expectedUserId, problemId, '/archive', adminProblemSchema, 'POST', {
    rowVersion,
  });
}
/** 只能删除从未公开过的题目；公开过的只能归档。 */
export async function deleteProblem(expectedUserId: string, problemId: string, rowVersion: number) {
  return withCsrf((csrfToken) =>
    requestVoid(`/api/admin/problems/${problemId}?rowVersion=${rowVersion}`, {
      method: 'DELETE',
      expectedUserId,
      csrfToken,
    }),
  );
}

export function readyLanguagesQuery(slug: string) {
  return queryOptions({
    queryKey: problemKeys.readyLanguages(slug),
    queryFn: async ({ signal }) =>
      (
        await requestJson(
          `/api/problems/${slug}/languages`,
          z.object({
            items: z
              .array(languageSummarySchema.extend({ starterCode: z.string() }).strip())
              .max(32),
          }),
          { signal },
        )
      ).data.items,
    refetchInterval: 10_000,
    staleTime: 0,
  });
}

export function replaceProblemLanguages(
  expectedUserId: string,
  problemId: string,
  request: ReplaceProblemLanguagesRequest,
) {
  for (const language of request.allowedLanguages) {
    checkLanguageSource(language.starterCode, language.judgeTemplate, language.id + ' 的');
  }
  return problemRequest(
    expectedUserId,
    problemId,
    '/languages',
    adminProblemSchema,
    'PUT',
    request,
  );
}

const languageLimitsSchema = z
  .object({
    languageId: languageIdSchema,
    method: z.enum(limitMethodValues).nullable().default(null),
    previous: z
      .object({
        kind: z.enum(calibrationKindValues),
        method: z.enum(limitMethodValues),
        cpuNs: z.number().int().positive(),
        memoryBytes: z.number().int().positive(),
        clockNs: z.number().int().positive().nullable(),
      })
      .optional(),
    limitSource: z.enum(limitSourceValues).nullable(),
    cpuNs: z.number().int().positive().nullable(),
    memoryBytes: z.number().int().positive().nullable(),
    clockNs: z.number().int().positive().nullable(),
    calibrationId: id.nullable(),
    cpuCapped: z.boolean(),
    memoryCapped: z.boolean(),
    unavailableReason: z.enum(limitUnavailableValues).nullable(),
  })
  .strip()
  .transform(({ previous, ...effective }) => (previous ? { ...effective, previous } : effective));

export function languageLimitsQuery(problem: Pick<AdminProblem, 'id' | 'testData'>, active = true) {
  return queryOptions({
    queryKey: [...problemKeys.limits(problem.id), problem.testData?.digest],
    enabled: active && problem.testData !== null,
    queryFn: async ({ signal }) =>
      (
        await requestJson(
          `/api/admin/problems/${problem.id}/limits`,
          z.object({ languages: z.array(languageLimitsSchema).min(1).max(32) }).strip(),
          { signal },
        )
      ).data.languages,
  });
}
