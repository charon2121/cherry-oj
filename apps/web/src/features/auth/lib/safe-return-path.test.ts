import { describe, expect, test } from 'vitest';

import { passwordChangeHref, passwordChangeSearch, safeReturnPath } from './safe-return-path';

describe('safeReturnPath', () => {
  test.each([
    undefined,
    null,
    '',
    'admin/users',
    'https://evil.example/steal',
    '//evil.example/steal',
    '/\\evil.example/steal',
    '/admin\n/users',
    '/problems/..//not-a-task',
    '/login?returnTo=%2Fproblems',
    '/problems/../login/',
  ])('rejects an unsafe return target: %s', (target) => {
    expect(safeReturnPath(target)).toBe('/');
  });

  test.each(['/admin/users?page=2', '/account/password', '/problems#recent'])(
    'keeps a same-origin root-relative target: %s',
    (target) => {
      expect(safeReturnPath(target)).toBe(target);
    },
  );
});

describe('password change return target', () => {
  test('preserves the task query and fragment through the intermediate password page', () => {
    const task = '/problems?difficulty=EASY#problem-set';
    expect(passwordChangeSearch(task)).toEqual({ returnTo: task });
    const passwordUrl = new URL(passwordChangeHref(task), window.location.origin);
    expect(passwordUrl.pathname).toBe('/account/password');
    expect(passwordUrl.searchParams.get('returnTo')).toBe(task);
  });

  test('finishes at the home page when the return target is another password form', () => {
    expect(passwordChangeSearch('/account/%70assword?returnTo=%2Fproblems')).toEqual({});
  });
});
