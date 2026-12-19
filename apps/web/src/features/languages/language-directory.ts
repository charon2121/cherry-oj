import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';

import type { PublicLanguageDirectory, PublicLanguageSummary } from '@/generated/api';
import { requestJson } from '@/lib/api/api-client';

import { languageIdSchema } from './language';

const directorySchema = z.object({
  items: z
    .array(
      z.object({
        id: languageIdSchema,
        displayName: z.string().refine((name) => name.trim() !== '' && [...name].length <= 64),
      }),
    )
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length),
}) satisfies z.ZodType<PublicLanguageDirectory>;

/** 只用于名称和筛选。可作答范围仍由每道题的就绪语言决定。 */
export function languageDirectoryQuery() {
  return queryOptions({
    queryKey: ['language-directory'],
    queryFn: async ({ signal }) =>
      (await requestJson('/api/languages', directorySchema, { signal })).data.items,
    staleTime: 60_000,
    retry: false,
  });
}

export function languageLabels(
  directory: readonly PublicLanguageSummary[] | undefined,
  configured: readonly PublicLanguageSummary[] = [],
) {
  // 目录请求失败或新语言尚未同步时，仍能用题目本身的显示名。
  const labels = new Map(configured.map((item) => [item.id, item.displayName]));
  for (const item of directory ?? []) labels.set(item.id, item.displayName);
  return labels;
}
