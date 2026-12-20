import { assert, expect, test } from 'vitest';

import type { AdminProblem } from '@/generated/api';

import { reviewDataLimits } from '../lib/test-data-limits';
import { testDataConfirmation } from './test-data-limits';

const problemId = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772';
const original = 'a'.repeat(64);
const digest = 'b'.repeat(64);
const date = '2026-10-07T00:00:00Z';

function problem(digest: string, languages = ['cpp', 'pypy', 'java']) {
  return {
    id: problemId,
    slug: 'sum',
    title: '求和',
    visibility: 'PUBLIC',
    status: 'ACTIVE',
    codeMode: 'ACM',
    statementMarkdown: '两数相加',
    inputDescriptionMarkdown: '两个数',
    outputDescriptionMarkdown: '和',
    constraintsMarkdown: null,
    hintMarkdown: null,
    difficulty: 'EASY',
    tags: [],
    samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
    allowedLanguages: languages.map((id) => ({
      id,
      displayName: id,
      starterCode: '',
      judgeTemplate: null,
      solutionPrefix: null,
    })),
    testData: {
      digest,
      testcaseCount: 1,
      totalBytes: 4,
      updatedAt: date,
      manifest: {
        testcaseCount: 1,
        totalBytes: 4,
        files: [
          { name: '1.in', sizeBytes: 3, sha256: digest },
          { name: '1.out', sizeBytes: 1, sha256: digest },
        ],
      },
    },
    createdAt: date,
    updatedAt: date,
    publishedAt: date,
    rowVersion: 1,
  } satisfies AdminProblem;
}

const baseValues = { cpuNs: 1_000_000_001, memoryBytes: 134_217_729, clockNs: null };
const overrideValues = { cpuNs: 2_000_000_000, memoryBytes: 268_435_456, clockNs: 4_000_000_000 };
const base = {
  ...baseValues,
  languageId: 'cpp',
  method: 'BENCHMARK',
  limitSource: 'BASE',
  calibrationId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65773',
  cpuCapped: false,
  memoryCapped: false,
  unavailableReason: null,
} as const;
const derived = {
  ...base,
  languageId: 'pypy',
  limitSource: 'DERIVED',
  cpuNs: 3_000_000_000,
} as const;
const override = {
  ...base,
  ...overrideValues,
  languageId: 'java',
  method: 'MANUAL',
  limitSource: 'OVERRIDE',
  calibrationId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65774',
} as const;
const expired = {
  languageId: 'pypy',
  limitSource: null,
  method: null,
  calibrationId: null,
  cpuNs: null,
  memoryBytes: null,
  clockNs: null,
  cpuCapped: false,
  memoryCapped: false,
  unavailableReason: 'NO_CALIBRATION',
} as const;
const expiredBase = {
  ...expired,
  languageId: 'cpp',
  previous: { ...baseValues, kind: 'BASE', method: 'BENCHMARK' },
} as const;
test('只确认生效的直接限制，保留纳秒、单字节和自动墙钟供核对', () => {
  const reviewed = reviewDataLimits(problem(original), [override, base, derived]);
  assert.isDefined(reviewed);
  expect(reviewed.derived).toEqual(['pypy']);
  expect(reviewed.direct).toMatchObject([baseValues, overrideValues]);
  expect(testDataConfirmation(problemId, reviewed, original)).toStrictEqual({
    testDataHeaders: {
      'X-Test-Data-Base': original,
      'X-Reuse-Limits': base.calibrationId + ',' + override.calibrationId,
    },
  });
  expect(() => testDataConfirmation(problemId, reviewed, digest)).toThrow('重新核对');
  expect(() => testDataConfirmation(problemId, reviewed, null)).toThrow('重新核对');
  expect(() => testDataConfirmation(override.calibrationId, reviewed)).toThrow('重新核对');
});

test('只存在有效的单独设置时不虚构基准，不携带过期记录', () => {
  const review = reviewDataLimits(problem(original), [expiredBase, expired, override]);
  assert.isDefined(review);
  expect(review.direct.map((row) => row.kind)).toEqual(['OVERRIDE']);
  expect(testDataConfirmation(problemId, review)).toStrictEqual({
    testDataHeaders: { 'X-Test-Data-Base': original, 'X-Reuse-Limits': override.calibrationId },
  });
});

test.each([
  { reason: '无记录', rows: undefined },
  { reason: '全部过期', rows: [expiredBase, expired, { ...expired, languageId: 'java' }] },
  { reason: '缺少语言', rows: [base, derived] },
  { reason: '限制来源不明确', rows: [base, derived, { ...override, method: null }] },
  { reason: '推导基准不可见', rows: [expiredBase, derived, override] },
  {
    reason: '推导基准编号不符',
    rows: [base, { ...derived, calibrationId: override.calibrationId }, override],
  },
  { reason: '推导来源不符', rows: [base, { ...derived, method: null }, override] },
  {
    reason: '直接记录编号重复',
    rows: [base, derived, { ...override, calibrationId: base.calibrationId }],
  },
  {
    reason: '记录编号含大写',
    rows: [base, derived, { ...override, calibrationId: override.calibrationId.toUpperCase() }],
  },
])('$reason 时不提供沿用确认', ({ rows }) => {
  expect(reviewDataLimits(problem(original), rows)).toBeUndefined();
});

test('私有题不附加公开题确认头', () => {
  const review = reviewDataLimits({ ...problem(original), visibility: 'PRIVATE' }, [
    base,
    derived,
    override,
  ]);
  expect(review).toBeUndefined();
  expect(testDataConfirmation(problemId, review)).toStrictEqual({});
});
