import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';

import { server } from '@/test/mocks/server';

import { readSelection, selectionBlock } from './test-data-selection';

test('reads the selected inputs by digest in judge order, retaining names, blank lines and BOM', async () => {
  const requested: string[] = [];
  server.use(
    http.get('/api/admin/problems/sum/test-data/files/:name', ({ request, params }) => {
      requested.push(new URL(request.url).searchParams.get('digest') + '/' + String(params.name));
      const bytes =
        params.name === 'bad.in'
          ? new Uint8Array([255])
          : new TextEncoder().encode(params.name === '02.in' ? '\ufeff 42\r\n\n' : '');
      return new HttpResponse(bytes, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(bytes.byteLength),
          'X-Request-Id': 'req_test_data_copy_selection',
        },
      });
    }),
  );
  const { signal } = new AbortController();
  const copied = await readSelection('sum', 'a', ['02', '01'], signal);
  expect(requested.sort()).toEqual(['a/01.in', 'a/02.in']);
  expect(copied).toEqual([
    { name: '02', input: '\ufeff 42\r\n\n' },
    { name: '01', input: '' },
  ]);
  await expect(readSelection('sum', 'b', ['01', 'bad'], signal)).rejects.toThrow(
    'bad.in 不是有效的 UTF-8 文件',
  );
});

test('checks limits before fetching any .in content', () => {
  const source = { name: '01', inputBytes: 65536, outputBytes: 700000 };
  const rows = [{ key: 'saved:01', name: '01', source }];
  const batch = Array.from({ length: 64 }, (_, i) => ({
    key: 'saved:' + i,
    name: String(i),
    source,
  }));
  expect(selectionBlock(batch)).toBeUndefined();
  expect(selectionBlock([...batch, ...rows])).toContain('64 组');
  source.inputBytes = 65537;
  expect(selectionBlock(rows)).toContain('64 KiB');
});
