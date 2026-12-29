import { expect, it } from 'vitest';

it('uses the browser Storage implementation for both storage areas', () => {
  expect(window.localStorage).toBeInstanceOf(Storage);
  expect(window.sessionStorage).toBeInstanceOf(Storage);
  expect(window.localStorage).not.toBe(window.sessionStorage);
});
