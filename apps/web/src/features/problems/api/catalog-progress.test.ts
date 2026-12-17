import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';

import { authKeys } from '@/features/auth/api/session-query';
import { server } from '@/test/mocks/server';

import { catalogProgressQuery } from './catalog-progress';

const requestId = 'req_catalog_progress_test';
const userId = 'd0e35399-6487-4ac8-8138-8d5bd60eb003';
const first = { problemId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772', status: 'SOLVED' };
const second = { problemId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65773', status: 'ATTEMPTED' };
const query = catalogProgressQuery(userId, [first.problemId, second.problemId]);

function authenticatedClient() {
  const client = new QueryClient();
  client.setQueryData(authKeys.session(), {
    authenticated: true,
    user: { id: userId, status: 'ACTIVE', passwordChangeRequired: false },
  });
  return client;
}

function response(items: (typeof first)[]) {
  return HttpResponse.json(
    { data: { items }, meta: { requestId } },
    { headers: { 'X-Request-Id': requestId } },
  );
}

test.each([
  { reason: 'unexpected order', items: [second, first] },
  { reason: 'duplicate row', items: [first, first] },
  { reason: 'unknown status', items: [first, { ...second, status: 'UNKNOWN' }] },
])('rejects progress with $reason', async ({ items }) => {
  const client = authenticatedClient();
  server.use(http.get('/api/submissions/progress', () => response(items)));
  await expect(client.fetchQuery(query)).rejects.toMatchObject({ kind: 'contract' });
  client.clear();
});

test('never caches a late progress batch after sign-out', async () => {
  const client = authenticatedClient();
  server.use(
    http.get('/api/submissions/progress', () => {
      client.setQueryData(authKeys.session(), { authenticated: false });
      return response([first, second]);
    }),
  );
  await expect(client.fetchQuery(query)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(client.getQueryData(query.queryKey)).toBeUndefined();
  client.clear();
});
