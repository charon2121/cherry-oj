import { z } from 'zod';

import { generatePlanSchema } from '@/features/problems/api/authoring-api';
import { maxTestcases, testcaseNamePattern } from '@/features/problems/lib/test-data-draft';
import type {
  AgentAction,
  AgentTestDataEditArguments,
  AgentTestDataEditBaseline,
  AgentTestDataEditResult,
  AgentTestDataGenerateArguments,
  AgentTestDataListArguments,
  AgentTestDataListResult,
  AgentTool,
} from '@/generated/api';

export const directorySize = 20;
const page = z
  .int()
  .min(1)
  .max(Math.ceil(maxTestcases / directorySize));
const count = z.int().min(0).max(maxTestcases);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const baseDigest = z.union([digest, z.literal('NONE')]);
const name = z.string().regex(testcaseNamePattern);
const list = z.strictObject({
  problemId: z.uuid(),
  page,
}) satisfies z.ZodType<AgentTestDataListArguments>;
const directory = z.strictObject({
  page,
  testcaseCount: count,
  testDataDigest: baseDigest,
  names: z.array(name).max(directorySize),
}) satisfies z.ZodType<AgentTestDataListResult>;

const change = z
  .strictObject({
    name,
    op: z.enum(['ADD', 'UPDATE', 'DELETE']),
    input: z.string().nullable(),
    output: z.string().nullable(),
  })
  .refine(({ op, input, output }) => {
    // 空文件是有意写入的内容，只有 null 表示保留这一侧。
    if (op === 'ADD') return input !== null && output !== null;
    if (op === 'UPDATE') return input !== null || output !== null;
    return input === null && output === null;
  });
const edit = z.strictObject({
  problemId: z.uuid(),
  baseDigest,
  mode: z.enum(['PATCH', 'REPLACE']),
  changes: z.array(change).min(1).max(64),
}) satisfies z.ZodType<AgentTestDataEditArguments>;
const before = z.strictObject({
  rowVersion: z.int().nonnegative(),
  currentCount: count,
  testcaseCount: count.min(1),
}) satisfies z.ZodType<AgentTestDataEditBaseline>;
const saved = z.strictObject({
  testcaseCount: count.min(1),
  testDataDigest: digest,
  changed: z.boolean(),
  verified: z.literal(false),
}) satisfies z.ZodType<AgentTestDataEditResult>;

const generation = generatePlanSchema
  .omit({ mode: true })
  .extend({ problemId: z.uuid() }) satisfies z.ZodType<AgentTestDataGenerateArguments>;
const buildBaseline = z.strictObject({
  problemId: z.uuid(),
  rowVersion: z.int().nonnegative(),
  testDataDigest: digest.nullable(),
  buildDigest: digest,
});

export function generationReview(problemId: string | null, args: unknown, baseline: unknown) {
  const request = generation.safeParse(args).data;
  const data = buildBaseline.safeParse(baseline).data;
  if (request && data && request.problemId === problemId && data.problemId === problemId)
    return { request, data };
}

// 工具目录通过描述前缀提示构建器不可用。这里只控制展示，执行前仍由服务端复核。
export function generationAvailable(sandboxEnabled: boolean, tool: AgentTool | undefined) {
  return sandboxEnabled && !!tool && !tool.description.startsWith('当前环境不可用。');
}

export function isDirectTool(tool: string) {
  return tool === 'testdata_list' || tool === 'testdata_edit';
}

export function testDataReview(
  action: Pick<AgentAction, 'tool' | 'status' | 'problemId'>,
  args: unknown,
  baseline: unknown,
  result: unknown,
) {
  if (action.tool === 'testdata_list') {
    const request = list.safeParse(args).data;
    const data = directory.safeParse(result).data;
    if (
      !request ||
      request.problemId !== action.problemId ||
      !data ||
      request.page !== data.page ||
      data.names.length !==
        Math.min(
          directorySize,
          Math.max(0, data.testcaseCount - (data.page - 1) * directorySize),
        ) ||
      new Set(data.names).size !== data.names.length ||
      (data.testDataDigest === 'NONE') !== (data.testcaseCount === 0)
    )
      return;
    return { kind: 'list' as const, request, data };
  }
  if (action.tool !== 'testdata_edit') return;
  const request = edit.safeParse(args).data;
  const data = before.safeParse(baseline).data;
  if (
    !request ||
    request.problemId !== action.problemId ||
    !data ||
    (request.baseDigest === 'NONE') !== (data.currentCount === 0)
  )
    return;

  const { changes, mode } = request;
  if (new Set(changes.map((item) => item.name)).size !== changes.length) return;
  const added = changes.filter((item) => item.op === 'ADD').length;
  const removed = changes.filter((item) => item.op === 'DELETE').length;
  const updated = changes.length - added - removed;
  if (mode === 'REPLACE') {
    if (added !== changes.length || added !== data.testcaseCount) return;
  } else if (
    updated + removed > data.currentCount ||
    data.currentCount + added - removed !== data.testcaseCount
  )
    return;

  const outcome = saved.safeParse(result).data;
  if (action.status === 'SUCCEEDED') {
    if (
      !outcome ||
      outcome.testcaseCount !== data.testcaseCount ||
      outcome.changed !== (request.baseDigest !== outcome.testDataDigest)
    )
      return;
  } else if (result !== undefined) return;
  return { kind: 'edit' as const, request, data, outcome, added, removed, updated };
}

export type TestDataReview = NonNullable<ReturnType<typeof testDataReview>>;
