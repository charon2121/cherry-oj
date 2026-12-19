import { expect, test } from 'vitest';

import {
  createTestDataDraft,
  decodeTestDataText,
  describeTestDataChanges,
  emptyTestDataFile,
  encodeTestDataText,
  isTestDataDraftDirty,
  moveTestcases,
  nextTestcaseName,
  testDataEditRequest,
  writesEmptyOutput,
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

test('warns for newly empty outputs and cleared edits, preserving precise file contents', () => {
  const fresh = { key: 'new:0', name: '01' };
  const saved = { ...fresh, source: { name: '01', inputBytes: 1, outputBytes: 0 } };
  const empty = { text: '', original: emptyTestDataFile };
  expect(writesEmptyOutput(fresh)).toBe(true);
  expect(writesEmptyOutput(saved)).toBe(false);
  expect(writesEmptyOutput({ ...fresh, output: empty })).toBe(true);
  expect(writesEmptyOutput({ ...saved, output: empty })).toBe(true);
  expect(writesEmptyOutput({ ...fresh, output: { ...empty, text: ' \n' } })).toBe(false);
  expect(
    writesEmptyOutput({
      ...fresh,
      output: { ...empty, original: { ...empty.original, bom: true } },
    }),
  ).toBe(false);
});

test('moves edited and newly added pairs together in judge order, irrespective of selection order', () => {
  const cases = Array.from({ length: 130 }, (_, index) => {
    const name = String(index + 1);
    return {
      key: 'saved:' + name,
      name,
      source: { name, inputBytes: 1, outputBytes: 1, ordinal: index + 1 },
    };
  });
  const edited = {
    ...cases[0]!,
    name: 'renamed',
    output: { original: emptyTestDataFile, text: '42' },
  };
  const added = { key: 'new:0', name: 'added', input: { original: emptyTestDataFile, text: '7' } };
  const original = [edited, ...cases.slice(1), added];
  const keys = new Set([added.key, 'saved:65', edited.key]);
  const moved = moveTestcases(original, keys, 129);
  expect(moved.slice(0, 128)).toEqual([...cases.slice(1, 64), ...cases.slice(65)]);
  expect(moved[128]).toBe(edited);
  expect(moved[129]).toBe(cases[64]);
  expect(moved[130]).toBe(added);
  expect(original[0]).toBe(edited);
  expect(
    testDataEditRequest({
      baseDigest: digest,
      baseCaseCount: 130,
      testcases: moved,
    }).testcases.slice(-3),
  ).toEqual([
    { name: 'renamed', sourceName: '1', output: '42' },
    { name: '65', sourceName: '65' },
    { name: 'added', input: '7', output: '' },
  ]);
});

test('ignores invalid destinations, stale keys and moves to the same position', () => {
  const cases = ['01', '02', '03', '04'].map((key) => ({ key, name: key }));
  const keys = new Set(['03', '02']);
  for (const position of [0, 1.5, 2, 4, NaN]) {
    expect(moveTestcases(cases, keys, position)).toBe(cases);
  }
  expect(moveTestcases(cases, new Set(), 1)).toBe(cases);
  expect(moveTestcases(cases, new Set(['02', 'missing']), 1)).toBe(cases);
  expect(moveTestcases(cases, new Set(['02', '04']), 2).map(({ key }) => key)).toEqual([
    '01',
    '02',
    '04',
    '03',
  ]);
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
  const reordered = {
    ...draft,
    testcases: moveTestcases(draft.testcases, new Set(['saved:01']), 1),
  };
  expect(isTestDataDraftDirty(reordered)).toBe(true);
  expect(describeTestDataChanges(reordered)).toContain('判题顺序已调整');
  expect(testDataEditRequest(reordered).testcases.map(({ sourceName }) => sourceName)).toEqual([
    '01',
    'case.2',
  ]);
  expect(
    isTestDataDraftDirty({
      ...draft,
      testcases: moveTestcases(reordered.testcases, new Set(['saved:01']), 2),
    }),
  ).toBe(false);
  expect(describeTestDataChanges({ ...draft, testcases: draft.testcases.slice(1) })).toBe(
    '删除 1 组 · 保存后共 1 组',
  );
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
