import { z } from 'zod';

import { codeModeValues, difficultyValues, sortValues } from '@/generated/states';

import { validProblemTag } from './problem-tags';

export const defaultProblemCatalogSearch = { sort: 'UPDATED_DESC', size: 20 } as const;

export function problemCatalogRowAnchor(slug: string) {
  return `problem-${slug}`;
}

export const problemCatalogSearchSchema = z.object({
  q: z.string().min(1).max(100).optional().catch(undefined),
  difficulty: z.enum(difficultyValues).optional().catch(undefined),
  tag: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .catch(undefined)
    .transform((value) =>
      value === undefined
        ? undefined
        : (Array.isArray(value) ? value : [value]).filter(validProblemTag).slice(0, 10),
    ),
  codeMode: z.enum(codeModeValues).optional().catch(undefined),
  language: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/)
    .optional()
    .catch(undefined),
  sort: z
    .enum(sortValues)
    .catch(defaultProblemCatalogSearch.sort)
    .default(defaultProblemCatalogSearch.sort),
  cursor: z.string().min(1).max(2048).optional().catch(undefined),
  size: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .catch(defaultProblemCatalogSearch.size)
    .default(defaultProblemCatalogSearch.size),
});
