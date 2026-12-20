import { z } from 'zod';

import type { ProblemPackageComparison, ProblemPackagePreview } from '@/generated/api';
import { comparisonStatusValues } from '@/generated/states';
import { requestJson } from '@/lib/api/api-client';
import { withCsrf } from '@/lib/api/csrf';

import { authoringDetailSchema } from './authoring-api';

const base = '/api/admin/problems';
export const packageUrl = (id: string) => `${base}/${encodeURIComponent(id)}/package` as const;
const preview = z.object({
  title: z.string(),
  slug: z.string(),
  languageIds: z.array(z.string()),
  sampleCount: z.number().int().nonnegative(),
  testcaseCount: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
}) satisfies z.ZodType<ProblemPackagePreview>;
const materials = z
  .object({
    rowVersion: z.number().int().nonnegative(),
    references: z.array(
      z.object({ languageId: z.string(), referenceSource: z.string().nullable() }),
    ),
    authoring: z.record(z.string(), z.unknown()).nullable(),
    limitHints: z.array(z.unknown()),
  })
  .transform(({ authoring, limitHints, ...rest }) => ({
    ...rest,
    authoring: JSON.stringify(authoring, null, 2),
    limitHints: JSON.stringify(limitHints, null, 2),
  }));

export type MaterialDraft = z.output<typeof materials>;

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const ordinal = z.number().int().positive().nullable();
const comparison = z.object({
  status: z.enum(comparisonStatusValues),
  expectedDigest: digest.nullable(),
  actualDigest: digest,
  changes: z.array(
    z.object({
      name: z.string(),
      expectedOrdinal: ordinal,
      actualOrdinal: ordinal,
      inputChanged: z.boolean(),
      outputChanged: z.boolean(),
    }),
  ),
}) satisfies z.ZodType<ProblemPackageComparison>;

export function previewPackage(expectedUserId: string, source: Blob, signal: AbortSignal) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(`${base}/import/preview`, preview, {
          method: 'POST',
          expectedUserId,
          csrfToken,
          rawJson: source,
          signal,
        })
      ).data,
  );
}

export function restorePackage(expectedUserId: string, source: Blob, slug: string, key: string) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(
          `${base}/import?slug=${encodeURIComponent(slug)}`,
          z.object({ id: z.string().uuid(), slug: z.string() }),
          { method: 'POST', expectedUserId, csrfToken, rawJson: source, idempotencyKey: key },
        )
      ).data,
  );
}

export async function getMaterials(id: string, signal: AbortSignal) {
  return (
    await requestJson(`${packageUrl(id)}/materials`, materials, { signal, preserveIntegers: true })
  ).data;
}

export function saveMaterials(expectedUserId: string, id: string, draft: MaterialDraft) {
  for (const [label, source] of [
    ['生成方案', draft.authoring],
    ['限额建议', draft.limitHints],
  ] as const) {
    try {
      JSON.parse(source);
    } catch {
      throw new Error(label + '需要有效的 JSON。');
    }
  }
  // 保持手写整数原文，也让服务端能够发现重复字段。
  const rawJson = new Blob(
    [
      `{"rowVersion":${draft.rowVersion},"references":${JSON.stringify(draft.references)},"authoring":${draft.authoring},"limitHints":${draft.limitHints}}`,
    ],
    { type: 'application/json' },
  );
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(`${packageUrl(id)}/materials`, materials, {
          method: 'PUT',
          expectedUserId,
          csrfToken,
          rawJson,
          preserveIntegers: true,
        })
      ).data,
  );
}

export function rebuildPackage(
  expectedUserId: string,
  id: string,
  rowVersion: number,
  key: string,
) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(`${packageUrl(id)}/rebuild`, authoringDetailSchema, {
          method: 'POST',
          expectedUserId,
          csrfToken,
          body: { rowVersion },
          idempotencyKey: key,
        })
      ).data,
  );
}

export async function compareBuild(id: string, jobId: string, signal: AbortSignal) {
  return (
    await requestJson(
      `${base}/${encodeURIComponent(id)}/authoring/jobs/${encodeURIComponent(jobId)}/comparison`,
      comparison,
      { signal },
    )
  ).data;
}
