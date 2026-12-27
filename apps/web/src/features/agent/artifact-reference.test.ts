import { expect, test } from 'vitest';

import { referenceHint } from './artifact-reference';
test.each([11999, 12000, 12001, 48000])('引用长度按码点判断 · %i', (n) => {
  const text = '😀'.repeat(n);
  expect(referenceHint(text, true)).toBe(
    n > 12000 ? '长文仅直接带入开头，后文需分段读取。可以指定章节。' : '',
  );
  expect(referenceHint(text, false).includes('未授权')).toBe(n > 12000);
});
