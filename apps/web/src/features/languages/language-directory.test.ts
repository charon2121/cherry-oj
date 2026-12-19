import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';

import { server } from '@/test/mocks/server';

import { languageDirectoryQuery, languageLabels } from './language-directory';

const requestId = 'req_public_languages_test';
const cpp = { id: 'cpp', displayName: 'C++' };

function directory(items: unknown[]) {
  return HttpResponse.json(
    { data: { items }, meta: { requestId } },
    { headers: { 'X-Request-Id': requestId } },
  );
}

test('one public directory serves both history views without passing problem or user identifiers', async () => {
  const client = new QueryClient();
  const requests: Request[] = [];
  server.use(
    http.get('/api/languages', ({ request }) => {
      requests.push(request);
      return directory([cpp, { id: 'old', displayName: '历史语言', unrelated: 1 }]);
    }),
  );
  const names = await client.fetchQuery(languageDirectoryQuery());
  await client.fetchQuery(languageDirectoryQuery());
  expect(requests).toHaveLength(1);
  expect(requests[0]?.url).toMatch(/\/api\/languages$/);
  expect(requests[0]?.headers.has('X-Expected-User-Id')).toBe(false);
  expect(names).toEqual([cpp, { id: 'old', displayName: '历史语言' }]);
  const configured = [
    { id: 'cpp', displayName: '旧名称' },
    { id: 'c', displayName: 'C' },
  ];
  const labels = languageLabels(names, configured);
  expect(labels.get('cpp')).toBe('C++');
  expect(labels.get('old')).toBe('历史语言');
  expect(labels.get('c')).toBe('C');
  expect(languageLabels(undefined, configured).get('cpp')).toBe('旧名称');
  client.clear();
});

test.each([
  [cpp, cpp],
  [cpp, { id: 'unknown', displayName: '  ' }],
  [cpp, { id: 'BAD', displayName: 'Unknown' }],
])('rejects a malformed language directory', async (first, second) => {
  const client = new QueryClient();
  server.use(http.get('/api/languages', () => directory([first, second])));
  await expect(client.fetchQuery(languageDirectoryQuery())).rejects.toMatchObject({
    kind: 'contract',
  });
  client.clear();
});
