import { expect, test } from 'vitest';

import { authoringDetailSchema } from './authoring-api';

const job = {
  id: crypto.randomUUID(),
  rowVersion: 0,
  attempt: 1,
  kind: 'BUILD',
  mode: 'GENERATE_CASES',
  status: 'SUCCEEDED',
  stage: 'COMPLETE',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  appliedAt: null,
};
const buildResult = {
  schemaVersion: 1,
  mode: job.mode,
  status: 'SUCCEEDED',
  stage: 'EXPORT',
  testDataDigest: 'a'.repeat(64),
  testcaseCount: 1,
  languages: [{ languageId: 'cpp', status: 'NOT_RUN', verdict: 'RAN' }],
};
const detail = { job, buildResult, proposal: null, errorCode: null, reportAvailable: true };

test('程序生成、完整验题与生成失败的任务结果按各自模式读取', () => {
  expect(authoringDetailSchema.parse(detail)).toEqual(detail);
  expect(
    authoringDetailSchema.safeParse({
      ...detail,
      job: { ...job, mode: undefined },
      buildResult: {
        ...buildResult,
        mode: undefined,
        languages: [{ languageId: 'cpp', status: 'PASSED', verdict: 'AC' }],
      },
    }).success,
  ).toBe(true);
  expect(
    authoringDetailSchema.safeParse({
      ...detail,
      job: { ...job, status: 'FAILED', stage: 'GENERATOR' },
      buildResult: {
        schemaVersion: 1,
        mode: job.mode,
        status: 'FAILED',
        stage: 'GENERATOR',
        languages: [],
      },
      errorCode: 'AUTHORING_BUILD_FAILED',
    }).success,
  ).toBe(true);
});

test('不接受与任务模式不符、来源未知或混入提案的生成结果', () => {
  for (const mode of [undefined, 'ANSWERS_ONLY', 'UNKNOWN']) {
    expect(
      authoringDetailSchema.safeParse({ ...detail, buildResult: { ...buildResult, mode } }).success,
    ).toBe(false);
    expect(authoringDetailSchema.safeParse({ ...detail, job: { ...job, mode } }).success).toBe(
      false,
    );
  }
  expect(
    authoringDetailSchema.safeParse({
      ...detail,
      job: { ...job, kind: 'PROPOSAL' },
      buildResult: null,
    }).success,
  ).toBe(false);
});

test('已完成的生成任务必须带有明确的候选和运行结果，RAN 不可冒充验题通过', () => {
  for (const invalid of [
    { testDataDigest: undefined },
    { testcaseCount: 0 },
    { languages: [] },
    { languages: [{ languageId: 'cpp', status: 'PASSED', verdict: 'AC' }] },
  ]) {
    expect(
      authoringDetailSchema.safeParse({ ...detail, buildResult: { ...buildResult, ...invalid } })
        .success,
    ).toBe(false);
  }
  expect(
    authoringDetailSchema.safeParse({
      ...detail,
      job: { ...job, mode: undefined },
      buildResult: { ...buildResult, mode: undefined },
    }).success,
  ).toBe(false);
});
