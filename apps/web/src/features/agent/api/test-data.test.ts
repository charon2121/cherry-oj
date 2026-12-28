import { describe, expect, it } from 'vitest';

import type {
  AgentAction,
  AgentTestDataEditArguments,
  AgentTestDataGenerateArguments,
} from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';

import { generationReview, testDataReview } from './test-data';

const problemId = crypto.randomUUID();
const action = { tool: 'testdata_edit', status: 'PENDING', problemId } satisfies Pick<
  AgentAction,
  'tool' | 'status' | 'problemId'
>;
const update = { name: 'edge', op: 'UPDATE', input: '', output: null } as const;
const request: AgentTestDataEditArguments = {
  problemId,
  mode: 'PATCH',
  baseDigest: 'a'.repeat(64),
  changes: [update],
};
const baseline = { rowVersion: 0, currentCount: 2, testcaseCount: 2 };

describe('程序生成测试点核对', () => {
  const point = { name: '02.Edge', generatorInput: ' 17 6\r\n' };
  const plan: AgentTestDataGenerateArguments = {
    problemId,
    languageId: 'cpp',
    generatorSource: 'int main() {}',
    referenceSource: 'int main() {return 0;}',
    limits: { cpuNs: 1_000_000_000, clockNs: 3_000_000_000, memoryBytes: 268_435_456 },
    cases: [point, { name: '01', generatorInput: '' }],
  };
  const before = { problemId, rowVersion: 0, testDataDigest: null, buildDigest: 'f'.repeat(64) };

  it('保留组序、空参数和换行，并核对题目和两份指纹', () => {
    expect(generationReview(problemId, plan, before)).toEqual({ request: plan, data: before });
    expect(generationReview(crypto.randomUUID(), plan, before)).toBeUndefined();
    for (const invalid of [
      { problemId: crypto.randomUUID() },
      { buildDigest: '' },
      { testDataDigest: 'NONE' },
    ])
      expect(generationReview(problemId, plan, { ...before, ...invalid })).toBeUndefined();
  });

  it.each([
    ['工具不接收 mode', { mode: 'GENERATE_CASES' }],
    ['标程缺失', { referenceSource: '' }],
    ['空计划', { cases: [] }],
    ['重复名称', { cases: [point, point] }],
    ['参数缺失', { cases: [{ name: '01' }] }],
    ['没有墙钟限制', { limits: { ...plan.limits, clockNs: 0 } }],
    [
      '源码字节数超限',
      { generatorSource: '字'.repeat(Math.ceil(authoringLimits.sourceBytes / 3)) },
    ],
    [
      '参数字节数超限',
      {
        cases: [
          { ...point, generatorInput: '字'.repeat(Math.ceil(authoringLimits.trialBytes / 3)) },
        ],
      },
    ],
  ])('%s 时无法核对', (_, invalid) => {
    expect(generationReview(problemId, { ...plan, ...invalid }, before)).toBeUndefined();
  });
});

describe('手写测试点核对', () => {
  it('空输入覆盖，原输出保留，批准前无执行结果', () => {
    expect(testDataReview(action, request, baseline, undefined)).toMatchObject({
      kind: 'edit',
      request,
      updated: 1,
      removed: 0,
      added: 0,
      outcome: undefined,
    });
  });
  it.each([
    ['非同一题', { problemId: crypto.randomUUID() }],
    ['题目已有数据', { baseDigest: 'NONE' }],
    ['两侧未填', { changes: [{ ...update, input: null }] }],
    ['新增缺少输出', { changes: [{ ...update, op: 'ADD' }] }],
    ['删除包含正文', { changes: [{ ...update, op: 'DELETE' }] }],
    ['不明操作', { changes: [{ ...update, op: 'RENAME' }] }],
    ['同名重复变更', { changes: [update, update] }],
    ['整套替换含修改', { mode: 'REPLACE' }],
    ['多余字段', { hidden: '不应展示' }],
  ])('%s 不可批准', (_, invalid) => {
    expect(testDataReview(action, { ...request, ...invalid }, baseline, undefined)).toBeUndefined();
  });
  it('拒绝与操作数量不符的结果，拒绝展示声称已验题的记录', () => {
    expect(
      testDataReview(action, request, { ...baseline, testcaseCount: 3 }, undefined),
    ).toBeUndefined();
    const done = { ...action, status: 'SUCCEEDED' as const };
    const unchanged = {
      testcaseCount: 2,
      testDataDigest: request.baseDigest,
      changed: false,
      verified: false,
    };
    expect(testDataReview(done, request, baseline, unchanged)).toMatchObject({
      outcome: unchanged,
    });
    expect(
      testDataReview(done, request, baseline, { ...unchanged, changed: true }),
    ).toBeUndefined();
    expect(
      testDataReview(done, request, baseline, { ...unchanged, verified: true }),
    ).toBeUndefined();
  });
  it('清单核对页码与空数据标记，不接受隐藏数据字段', () => {
    const list = { problemId, tool: 'testdata_list', status: 'SUCCEEDED' as const };
    const args = { problemId, page: 1 };
    const empty = { page: 1, testcaseCount: 0, names: [], testDataDigest: 'NONE' };
    expect(testDataReview(list, args, undefined, empty)).toMatchObject({
      kind: 'list',
      data: empty,
    });
    for (const invalid of [
      { page: 2 },
      { testDataDigest: request.baseDigest },
      { output: '隐藏输出' },
    ]) {
      expect(testDataReview(list, args, undefined, { ...empty, ...invalid })).toBeUndefined();
    }
  });
});
