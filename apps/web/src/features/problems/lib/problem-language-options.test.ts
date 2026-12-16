import { expect, test } from 'vitest';

import { driverSkeleton } from '@/features/languages/language';

import { problemLanguageOptions } from './problem-language-options';

const cpp = { id: 'cpp', starterCode: '', judgeTemplate: null };
const java = { id: 'java', starterCode: '', judgeTemplate: 'class Main {}' };
const catalog = [
  { id: 'java', displayName: 'Java 21', solutionPrefix: '\n', updatedAt: '2026-12-01' },
  { id: 'cpp', displayName: 'C++', solutionPrefix: '\n', updatedAt: '2026-12-01' },
  { id: 'c', displayName: 'C', solutionPrefix: '\n', updatedAt: '2026-12-01' },
];
const source = {
  catalog,
  saved: [cpp],
  drafts: [cpp],
  edited: {},
  validated: {},
};

test('ACM permits an empty starter and keeps platform-only languages separate', () => {
  const problem = { codeMode: 'ACM' as const, allowedLanguages: [{ ...cpp, displayName: 'C++' }] };
  const options = problemLanguageOptions({ ...source, problem });
  expect(options.map((option) => option.displayName)).toEqual(['C++', 'Java 21', 'C']);
  expect(options[0]).toMatchObject({ draft: cpp, issue: undefined, change: undefined });
  expect(options[1]).toMatchObject({ draft: undefined, issue: undefined, change: undefined });
});

test('CORE reports missing drivers, skeletons and previously edited drivers independently', () => {
  const problem = {
    codeMode: 'CORE' as const,
    allowedLanguages: [
      { ...cpp, displayName: 'C++' },
      { ...java, displayName: 'Java 21' },
    ],
  };
  const options = problemLanguageOptions({
    ...source,
    problem,
    drafts: [cpp, java, { id: 'c', starterCode: '', judgeTemplate: driverSkeleton('c') ?? null }],
    saved: [cpp, java],
    edited: { java: { calibrationId: 'old', before: null } },
    validated: { java: 'old' },
  });
  expect(options.map(({ issue }) => issue)).toEqual(['缺驱动', '驱动待验证', '仅有骨架']);
  expect(options[2]?.change).toBe('待新增');
  expect(
    problemLanguageOptions({
      ...source,
      problem,
      drafts: [java],
      saved: [java],
      edited: { java: { calibrationId: 'old', before: null } },
      validated: { java: 'new' },
    })[0]?.issue,
  ).toBeUndefined();
});

test('undoing a driver edit restores its prior configuration status', () => {
  const options = problemLanguageOptions({
    ...source,
    problem: { codeMode: 'CORE', allowedLanguages: [{ ...java, displayName: 'Java 21' }] },
    drafts: [java],
    saved: [java],
    edited: { java: { calibrationId: undefined, before: java.judgeTemplate } },
  });
  expect(options[0]).toMatchObject({ issue: undefined, change: undefined });
});

test('a missing catalog keeps saved names, shared prefixes and pending removals visible', () => {
  const c = { id: 'c', judgeTemplate: 'int main() {}', starterCode: '' };
  const options = problemLanguageOptions({
    ...source,
    catalog: undefined,
    problem: {
      codeMode: 'CORE',
      allowedLanguages: [
        { ...cpp, displayName: 'C++' },
        { ...java, displayName: 'Java 21', solutionPrefix: '\n' },
        { ...c, displayName: 'C', solutionPrefix: null },
      ],
    },
    saved: [cpp, java, c],
    drafts: [{ ...java, starterCode: 'class Solution {}' }, c],
  });
  expect(options[0]).toMatchObject({ displayName: 'Java 21', issue: undefined, change: '未保存' });
  expect(options[1]).toMatchObject({ displayName: 'C', issue: '缺平台前缀' });
  expect(options[2]).toMatchObject({ displayName: 'C++', change: '待移除', original: cpp });
});
