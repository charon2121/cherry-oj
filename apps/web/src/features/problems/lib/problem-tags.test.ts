import { expect, test } from 'vitest';

import { formatTagFilter, parseTagFilter, validProblemTag } from './problem-tags';

test('tag filters preserve comma tags when editing other filters', () => {
  const tags = ['a,b', '树，图', 'x\\y', '🍒'.repeat(17)];
  expect(parseTagFilter(formatTagFilter(tags))).toEqual(tags);
  expect(parseTagFilter('树，图,树, ')).toEqual(['树', '图']);
  expect(validProblemTag('🍒'.repeat(32))).toBe(true);
  expect(validProblemTag('🍒'.repeat(33))).toBe(false);
  expect(validProblemTag('\u00a0\ufeff')).toBe(false);
});
