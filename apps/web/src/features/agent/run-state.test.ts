import { expect, test } from 'vitest';

import { assignment } from './run-state';
test('只解释受理时的任务归属，不推断原任务终态', () => {
  expect(assignment(undefined, 'new')).toBe('');
  expect(assignment(['a'], 'a')).toBe('已补充到原任务');
  expect(assignment(['a', 'b'], 'b')).toContain('已有任务');
  expect(assignment(['a'], 'b')).toContain('另一任务');
  expect(assignment(['a'], null)).toContain('待核对');
});
