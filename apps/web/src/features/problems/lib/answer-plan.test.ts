import { expect, test } from 'vitest';

import type { AnswerPlan } from '@/generated/api';

import {
  appendAnswerInputs,
  newAnswerDraft,
  readAnswerFiles,
  validateAnswers,
} from './answer-plan';

const plan: AnswerPlan = {
  mode: 'ANSWERS_ONLY',
  languageId: 'cpp',
  limits: newAnswerDraft('cpp').limits,
  referenceSource: 'int main(){}',
  cases: [{ name: '01', input: '' }],
};

function input(name: string, bytes: Uint8Array<ArrayBuffer> = new Uint8Array()) {
  return Object.assign(new File([bytes], name), {
    arrayBuffer: () => Promise.resolve(bytes.buffer),
  });
}

test('input files keep their selection order, BOM, line endings and empty bytes', async () => {
  const raw = '\ufeff 中文 \r\n';
  expect(
    await readAnswerFiles([input('2.in', new TextEncoder().encode(raw)), input('01.in')], []),
  ).toEqual([
    { name: '2', input: raw },
    { name: '01', input: '' },
  ]);
});

test('transferring staged inputs keeps the current program and selects the first new input', async () => {
  const draft = {
    ...newAnswerDraft('cpp'),
    sources: { cpp: 'int main(){}' },
    cases: [{ name: 'original', input: '42\n' }],
  };
  const staged = await readAnswerFiles(
    [input('02.in', new TextEncoder().encode('\uFEFF 23\r\n')), input('01.in')],
    [],
  );
  const combined = appendAnswerInputs(draft, staged);
  expect(combined).toEqual({
    ...draft,
    selected: 1,
    cases: [...draft.cases, { name: '02', input: '\uFEFF 23\r\n' }, { name: '01', input: '' }],
  });
  expect(() => appendAnswerInputs(combined, staged)).toThrow('02.in · 测试点名称重复');
  const cases = Array.from({ length: 63 }, (_, i) => ({ name: 'old' + i, input: '' }));
  expect(() => appendAnswerInputs({ ...draft, cases }, staged)).toThrow('64 组');
  expect(draft.cases).toEqual([{ name: 'original', input: '42\n' }]);
  expect(staged).toHaveLength(2);
});

test('a single invalid file rejects the batch without changing previous input', async () => {
  const ok = input('02.in');
  for (const [bad, message] of [
    [input('01.in'), '重复'],
    [ok, '重复'],
    [input('03.out'), '.in 文件'],
    [input('../03.in'), '名称'],
    [input('03.in', new Uint8Array([255])), 'UTF-8'],
    [input('03.in', new Uint8Array(65537)), '64 KiB'],
  ] as const) {
    await expect(readAnswerFiles([ok, bad], plan.cases)).rejects.toThrow(message);
  }
  expect(plan.cases).toEqual([{ name: '01', input: '' }]);
});

test('manual input validates bytes, names, limits and case count before submitting', () => {
  const cases = Array.from({ length: 64 }, (_, i) => ({ name: String(i), input: '' }));
  expect(validateAnswers(plan)).toBeUndefined();
  expect(validateAnswers({ ...plan, cases })).toBeUndefined();
  expect(validateAnswers({ ...plan, cases: [...cases, { name: '64', input: '' }] })).toBeDefined();
  expect(validateAnswers({ ...plan, cases: [] })).toMatchObject({ field: 'cases' });
  expect(validateAnswers({ ...plan, cases: [...plan.cases, ...plan.cases] })).toMatchObject({
    field: 'name',
    index: 1,
  });
  expect(
    validateAnswers({ ...plan, cases: [{ name: '1', input: '字'.repeat(21846) }] }),
  ).toMatchObject({ field: 'input', index: 0 });
  expect(validateAnswers({ ...plan, referenceSource: '' })).toMatchObject({
    field: 'referenceSource',
  });
  expect(validateAnswers({ ...plan, referenceSource: '字'.repeat(21846) })?.message).toContain(
    '64 KiB',
  );
  expect(validateAnswers({ ...plan, limits: { ...plan.limits, cpuNs: 0 } })).toMatchObject({
    field: 'limits',
    key: 'cpuNs',
  });
});
