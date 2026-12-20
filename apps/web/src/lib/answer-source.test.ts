import { expect, test } from 'vitest';

import { answerSourceError } from './answer-source';
import { prefixMaxBytes, referenceSizeError, utf8Size } from './source-size';

test('CORE 标程按作答上限校验，ACM 按完整程序上限校验，前缀计入末尾换行', () => {
  const core = '🚀'.repeat(65_536);
  expect(referenceSizeError('CORE', core)).toBeUndefined();
  expect(referenceSizeError('CORE', core + 'x')).toContain('256 KiB');
  const acm = core.repeat(4);
  expect(referenceSizeError('ACM', acm)).toBeUndefined();
  expect(referenceSizeError('ACM', acm + 'x')).toContain('1 MiB');
  expect(utf8Size('和'.repeat(21_845) + '\n')).toBe(prefixMaxBytes);
});

test('empty answers and oversized UTF-8 source have distinct feedback', () => {
  expect(answerSourceError('')).toBe('请先编写代码。');
  expect(answerSourceError(' \r\n\t')).toBe('请先编写代码。');
  const atLimit = '和'.repeat(87_381) + 'a';
  expect(answerSourceError(atLimit)).toBeUndefined();
  expect(answerSourceError(atLimit + '\n')).toContain('256 KiB');
});
