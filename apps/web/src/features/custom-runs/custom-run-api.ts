import { z } from 'zod';

import { languageIdSchema } from '@/features/languages/language';
import type { CustomRunData, CustomRunRequest } from '@/generated/api';
import { ApiError, requestJson } from '@/lib/api/api-client';

// docs/protocols/custom-run.md：外层等待覆盖 Gateway 的总调用与错误返回余量。
const CUSTOM_RUN_TIMEOUT_NS = 210_000_000_000;

const bytes = (limit: number) =>
  z.string().refine((value) => new TextEncoder().encode(value).length <= limit);
const output = z
  .object({
    text: bytes(16384),
    capturedBytes: z.number().int().nonnegative(),
    truncated: z.boolean(),
  })
  .refine((v) => v.capturedBytes >= new TextEncoder().encode(v.text).length);
export const runSchema = z
  .object({
    problemId: z.string().uuid(),
    languageId: languageIdSchema,
    status: z.enum([
      'COMPLETED',
      'COMPILE_ERROR',
      'RUNTIME_ERROR',
      'TIME_LIMIT_EXCEEDED',
      'MEMORY_LIMIT_EXCEEDED',
      'OUTPUT_LIMIT_EXCEEDED',
    ]),
    cpuNs: z.number().int().nonnegative().optional(),
    memoryBytes: z.number().int().nonnegative().optional(),
    stdout: output.optional(),
    stderr: output.optional(),
    compileDiagnostic: bytes(8192).optional(),
    effectiveLimits: z.object({
      cpuNs: z.number().int().nonnegative(),
      memoryBytes: z.number().int().nonnegative(),
      clockNs: z.number().int().nonnegative(),
    }),
  })
  .refine((v) =>
    v.status === 'COMPILE_ERROR'
      ? v.compileDiagnostic !== undefined &&
        v.stdout === undefined &&
        v.stderr === undefined &&
        v.cpuNs === undefined &&
        v.memoryBytes === undefined
      : v.stdout !== undefined &&
        v.stderr !== undefined &&
        v.cpuNs !== undefined &&
        v.memoryBytes !== undefined &&
        v.compileDiagnostic === undefined,
  )
  .transform(
    (v) =>
      Object.fromEntries(
        Object.entries(v).filter(([, value]) => value !== undefined),
      ) as CustomRunData,
  );

export async function createCustomRun(
  body: CustomRunRequest,
  userId: string,
  callerSignal: AbortSignal,
) {
  const signal = AbortSignal.any([
    callerSignal,
    AbortSignal.timeout(CUSTOM_RUN_TIMEOUT_NS / 1_000_000),
  ]);
  // Obtain CSRF before POST. An uncertain execution must never be retried automatically.
  const csrf = await requestJson(
    '/api/auth/csrf',
    z.object({ token: z.string().min(16).max(512), headerName: z.literal('X-CSRF-Token') }),
    { signal },
  );
  const { data } = await requestJson('/api/custom-runs', runSchema, {
    method: 'POST',
    body,
    expectedUserId: userId,
    csrfToken: csrf.data.token,
    signal,
  });
  if (data.problemId !== body.problemId || data.languageId !== body.languageId)
    throw new ApiError('运行结果与当前请求的题目或语言不一致。', { kind: 'contract' });
  return data;
}
