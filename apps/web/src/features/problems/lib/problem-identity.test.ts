import { expect, test } from 'vitest';

import { suggestProblemSlug, validProblemSlug } from './problem-identity';

test('create and package import share the API limits for problem identifiers', () => {
  expect(validProblemSlug('a')).toBe(true);
  expect(validProblemSlug('a'.repeat(128))).toBe(true);
  for (const invalid of ['', 'A', '中文', 'two--sum', 'sum-', '../sum', 'a'.repeat(129)]) {
    expect(validProblemSlug(invalid)).toBe(false);
  }
});

test('generates editable identifiers from the title or the conflicting identifier', () => {
  const suffix = '09ab123';
  expect(suggestProblemSlug('  Ｔｗｏ Sum! ', '', suffix)).toBe('two-sum');
  expect(suggestProblemSlug('两数之和', '', suffix)).toBe('problem-09ab123');
  expect(suggestProblemSlug('其他标题', 'two-sum', suffix)).toBe('two-sum-09ab123');
  const long = 'a'.repeat(119) + '-b'.repeat(50);
  for (const current of [long, ''])
    expect(validProblemSlug(suggestProblemSlug(long, current, suffix))).toBe(true);
});
