import { expect, test } from 'vitest';

import { verificationReportSchema } from './verification-api';

const run = {
  id: crypto.randomUUID(),
  kind: 'ORACLE',
  version: 2,
  target: 'CURRENT',
  candidateJobId: null,
  testDataDigest: 'f'.repeat(64),
  status: 'FAILED',
  counts: { total: 5, executed: 2, passed: 1, unconfirmed: 1, skipped: 2 },
  stale: false,
  reason: '部分数据未通过。',
  createdAt: new Date().toISOString(),
};
const points = ['PASSED', 'MISMATCH', 'NODE_ERROR', 'SKIPPED', 'COMPILE_ERROR'].map(
  (verdict, i) => ({
    name: 't' + i,
    verdict,
    reason: null,
    expected: null,
    actual: null,
    truncated: false,
  }),
);
const report = { run, source: 'int main(){}', points };

test('逐点结果对齐实际执行数，编译失败和未获回执分开统计', () => {
  expect(verificationReportSchema.parse(report)).toEqual(report);
  for (const patch of [
    { counts: { ...run.counts, executed: 3, skipped: 1 } },
    { counts: { ...run.counts, skipped: 3, unconfirmed: 0 } },
    { counts: { ...run.counts, unconfirmed: 0 } },
    { status: 'SUCCEEDED' },
    { target: 'CANDIDATE' },
  ]) {
    expect(
      verificationReportSchema.safeParse({ ...report, run: { ...run, ...patch } }).success,
    ).toBe(false);
  }
  for (const incomplete of [[], points.slice(0, 4), points.map((p) => ({ ...p, name: 'test' }))]) {
    expect(verificationReportSchema.safeParse({ ...report, points: incomplete }).success).toBe(
      false,
    );
  }
});

test('待运行只报计划数，任务中断缺少整份回执时不能推断为未运行', () => {
  const counts = { total: 5, executed: 0, passed: 0, unconfirmed: 0, skipped: 0 };
  const queued = { ...report, run: { ...run, status: 'QUEUED', reason: null, counts }, points: [] };
  expect(verificationReportSchema.parse(queued)).toEqual(queued);
  expect(verificationReportSchema.safeParse({ ...queued, points }).success).toBe(false);
  const lost = { ...queued, run: { ...run, counts: { ...counts, unconfirmed: 5 } } };
  expect(verificationReportSchema.parse(lost)).toEqual(lost);
  const skipped = { ...queued, run: { ...run, counts: { ...counts, skipped: 5 } } };
  expect(verificationReportSchema.safeParse(skipped).success).toBe(false);
});

test('历史报告保留当时的程序、候选编号和成功结论', () => {
  const history = {
    ...report,
    run: {
      ...run,
      target: 'CANDIDATE',
      candidateJobId: crypto.randomUUID(),
      stale: true,
      reason: null,
      status: 'SUCCEEDED',
      counts: { total: 1, executed: 1, passed: 1, unconfirmed: 0, skipped: 0 },
    },
    points: points.slice(0, 1),
  };
  expect(verificationReportSchema.parse(history)).toEqual(history);
});
