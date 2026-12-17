import { expect, test } from 'vitest';

import { answerSourceError } from './answer-source';

test('empty answers and oversized UTF-8 source have distinct feedback', () => {
  expect(answerSourceError('')).toBe('请先编写代码。');
  expect(answerSourceError(' \r\n\t')).toBe('请先编写代码。');
  const atLimit = '和'.repeat(87_381) + 'a';
  expect(answerSourceError(atLimit)).toBeUndefined();
  expect(answerSourceError(atLimit + '\n')).toContain('256 KiB');
});
