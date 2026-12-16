import { expect, test } from 'vitest';

import {
  emptyTestDataFile,
  maxTestcases,
  type TestDataDraft,
  testDataEditRequest,
} from './test-data-draft';
import { appendTestDataFiles } from './test-data-import';

const draft: TestDataDraft = {
  baseDigest: 'a'.repeat(64),
  baseCaseCount: 1,
  testcases: [
    {
      key: 'saved:old',
      name: 'renamed',
      source: { name: 'old', inputBytes: 900000, outputBytes: 1 },
    },
    { key: 'new:0', name: 'manual', input: { original: emptyTestDataFile, text: ' 2\n' } },
  ],
};
function file(name: string, text: string | Uint8Array<ArrayBuffer> = '') {
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
  return Object.assign(new File([bytes], name), {
    arrayBuffer: () => Promise.resolve(bytes.buffer),
  });
}

test('appends paired files to saved and hand-written cases in first selection order without changing bytes', async () => {
  const raw = '\uFEFF中文\t \r\n\r\n';
  const combined = await appendTestDataFiles(
    draft,
    [file('b.02.out', raw), file('a.in', '1\n'), file('a.out', '2'), file('b.02.in')],
    1,
  );
  expect(testDataEditRequest(combined)).toEqual({
    baseDigest: draft.baseDigest,
    testcases: [
      { sourceName: 'old', name: 'renamed' },
      { name: 'manual', input: ' 2\n', output: '' },
      { name: 'b.02', input: '', output: raw },
      { name: 'a', input: '1\n', output: '2' },
    ],
  });
  expect(new Set(combined.testcases.map((item) => item.key)).size).toBe(4);
  expect(draft.testcases).toHaveLength(2);
});

test('rejects the entire selection on a missing pair, collision, invalid file or size overflow', async () => {
  const ok = [file('ok.in'), file('ok.out')];
  for (const [batch, expected] of [
    [[file('missing.in')], 'missing.out'],
    [[file('missing.out')], 'missing.in'],
    [[file('manual.in')], '已存在'],
    [[file('renamed.out')], '已存在'],
    [[file('ok.out')], '重复'],
    [[file('test.txt')], '.in 或 .out'],
    [[file('../test.in')], '名称'],
    [[file('bad.in', new Uint8Array([255])), file('bad.out')], 'UTF-8'],
    [[file('bad.in'), file('bad.out', 'bad\r\ngood\n')], '换行'],
    [[file('bad.in', new Uint8Array(512 * 1024 + 1))], '512 KiB'],
    [[file('big.in', '\0'.repeat(512 * 1024)), file('big.out')], '2 MiB'],
  ] as const) {
    await expect(appendTestDataFiles(draft, [...ok, ...batch], 1)).rejects.toThrow(expected);
    expect(draft.testcases).toHaveLength(2);
  }
});

test('applies the testcase limit to the complete collection', async () => {
  const cases = Array.from({ length: maxTestcases }, (_, index) => ({
    key: String(index),
    name: String(index),
  }));
  const batch = [file('extra.in'), file('extra.out')];
  await expect(appendTestDataFiles({ ...draft, testcases: cases }, batch, 0)).rejects.toThrow(
    '1000',
  );
  expect(
    (await appendTestDataFiles({ ...draft, testcases: cases.slice(1) }, batch, 0)).testcases,
  ).toHaveLength(maxTestcases);
});
