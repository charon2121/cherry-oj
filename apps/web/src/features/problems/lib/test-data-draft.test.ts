import { expect, test } from 'vitest';

import {
  createTestDataDraft,
  decodeTestDataText,
  describeTestDataChanges,
  emptyTestDataFile,
  encodeTestDataText,
  isTestDataDraftDirty,
  nextTestcaseName,
  testDataEditRequest,
} from './test-data-draft';

const digest = 'a'.repeat(64);
const encoder = new TextEncoder();

test('suggests an available sequential file name without renaming existing cases', () => {
  expect(nextTestcaseName([])).toBe('01');
  expect(nextTestcaseName([{ name: 'custom' }, { name: '03' }])).toBe('04');
  expect(nextTestcaseName(Array.from({ length: 99 }, (_, i) => ({ name: String(i + 1) })))).toBe(
    '100',
  );
});

test('keeps paired files in manifest order, including dotted names and untouched large files', () => {
  const data = {
    digest,
    testcaseCount: 2,
    totalBytes: 700_010,
    updatedAt: '2026-12-02T00:00:00Z',
    manifest: {
      testcaseCount: 2,
      totalBytes: 700_010,
      files: [
        { name: 'case.2.in', sizeBytes: 0, sha256: digest },
        { name: 'case.2.out', sizeBytes: 700_000, sha256: digest },
        { name: '01.in', sizeBytes: 6, sha256: digest },
        { name: '01.out', sizeBytes: 4, sha256: digest },
      ],
    },
  };
  const draft = createTestDataDraft(data);
  if (!draft) throw new Error('清单应有效');

  expect(isTestDataDraftDirty(draft)).toBe(false);
  expect(testDataEditRequest(draft)).toEqual({
    baseDigest: digest,
    testcases: [
      { name: 'case.2', sourceName: 'case.2' },
      { name: '01', sourceName: '01' },
    ],
  });
  const first = draft.testcases[0];
  if (!first) throw new Error('应有第一组');
  const changed = {
    ...draft,
    testcases: [
      { ...first, name: 'renamed', input: { text: ' ', original: emptyTestDataFile } },
      { key: 'new:0', name: '03' },
    ],
  };
  expect(isTestDataDraftDirty(changed)).toBe(true);
  expect(describeTestDataChanges(changed)).toBe(
    '新增 1 组 · 修改 1 组 · 删除 1 组 · 保存后共 2 组',
  );
  expect(testDataEditRequest(changed)).toEqual({
    baseDigest: digest,
    testcases: [
      { name: 'renamed', sourceName: 'case.2', input: ' ' },
      { name: '03', input: '', output: '' },
    ],
  });
  expect(
    createTestDataDraft({
      ...data,
      manifest: { ...data.manifest, files: data.manifest.files.slice(1) },
    }),
  ).toBeUndefined();
});

test('round trips BOM, CRLF, spaces, tabs and trailing newlines through the editor', () => {
  const original = '\uFEFF  中国 \t\r\n\r\n';
  const decoded = decodeTestDataText(encoder.encode(original));
  expect(decoded).toEqual({ text: '  中国 \t\n\n', lineEnding: 'CRLF', bom: true });
  if (!decoded) throw new Error('应支持统一 CRLF');
  expect(encodeTestDataText(decoded, decoded.text)).toEqual(original);
  expect(encodeTestDataText(decoded, '\n')).toEqual('\uFEFF\r\n');
  expect(decodeTestDataText(new Uint8Array())).toEqual(emptyTestDataFile);
});

test('keeps unsupported encodings and mixed newline files out of the text editor', () => {
  expect(decodeTestDataText(encoder.encode('a\r\nb\n'))).toBeUndefined();
  expect(decodeTestDataText(encoder.encode('a\rb'))).toBeUndefined();
  expect(decodeTestDataText(new Uint8Array([0xc3, 0x28]))).toBeUndefined();
});
