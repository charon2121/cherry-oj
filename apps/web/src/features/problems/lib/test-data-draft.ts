import type { EditTestDataRequest, EditTestDataTestcase, TestData } from '@/generated/api';

export const testcaseNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,123}$/;
export const maxTestcases = 1000;

export function nextTestcaseName(cases: readonly { name: string }[]) {
  const names = new Set(cases.map(({ name }) => name));
  let number = cases.length + 1;
  while (names.has(String(number).padStart(2, '0'))) number++;
  return String(number).padStart(2, '0');
}

export type TestDataSide = 'input' | 'output';
export const fileExtensions = { input: 'in', output: 'out' } as const;

export type DraftTestcase = {
  key: string;
  name: string;
  source?: { name: string; inputBytes: number; outputBytes: number; ordinal?: number };
  input?: TestDataFileEdit;
  output?: TestDataFileEdit;
};

export type TestDataDraft = {
  baseDigest: string | null;
  baseCaseCount: number;
  testcases: DraftTestcase[];
};

// 只提示这次将写入空文件的输出。历史空文件、空格、换行和 BOM 均原样保留。
export function writesEmptyOutput({ source, output }: DraftTestcase) {
  return output ? !output.text && !output.original.bom : !source;
}

export function createTestDataDraft(data: TestData | null): TestDataDraft | undefined {
  if (!data) return { baseDigest: null, baseCaseCount: 0, testcases: [] };

  const files = data.manifest.files;
  const pairs = new Map<string, { input?: number; output?: number }>();
  for (const file of files) {
    const separator = file.name.lastIndexOf('.');
    const name = file.name.slice(0, separator);
    const extension = file.name.slice(separator);
    if (!testcaseNamePattern.test(name) || (extension !== '.in' && extension !== '.out')) {
      return undefined;
    }
    const side = extension === '.in' ? 'input' : 'output';
    const pair = pairs.get(name) ?? {};
    if (pair[side] !== undefined) return undefined;
    pairs.set(name, { ...pair, [side]: file.sizeBytes });
  }
  if (pairs.size !== data.testcaseCount) return undefined;

  const testcases: DraftTestcase[] = [];
  for (const [name, pair] of pairs) {
    if (pair.input === undefined || pair.output === undefined) return undefined;
    testcases.push({
      key: `saved:${name}`,
      name,
      source: {
        name,
        inputBytes: pair.input,
        outputBytes: pair.output,
        ordinal: testcases.length + 1,
      },
    });
  }
  return { baseDigest: data.digest, baseCaseCount: testcases.length, testcases };
}

// 比较保留项的相对顺序。只删除一个测试点时，后面的测试点只是序号前移。
function hasOrderChange(testcases: DraftTestcase[]) {
  let previous = 0;
  for (const { source } of testcases) {
    if (source?.ordinal === undefined) continue;
    if (source.ordinal < previous) return true;
    previous = source.ordinal;
  }
  return false;
}

// 目标序号为移动后第一组的位置，从 1 开始。跨页勾选的先后不影响组内判题顺序。
export function moveTestcases(cases: DraftTestcase[], keys: ReadonlySet<string>, position: number) {
  if (
    !keys.size ||
    !Number.isInteger(position) ||
    position < 1 ||
    position > cases.length - keys.size + 1
  ) {
    return cases;
  }
  const moved: DraftTestcase[] = [];
  const remaining: DraftTestcase[] = [];
  for (const item of cases) {
    if (keys.has(item.key)) moved.push(item);
    else remaining.push(item);
  }
  if (
    moved.length !== keys.size ||
    moved.every((item, index) => cases[position - 1 + index] === item)
  ) {
    return cases;
  }
  remaining.splice(position - 1, 0, ...moved);
  return remaining;
}

export function isTestDataDraftDirty(draft: TestDataDraft): boolean {
  return (
    draft.testcases.length !== draft.baseCaseCount ||
    hasOrderChange(draft.testcases) ||
    draft.testcases.some(
      ({ name, source, input, output }) =>
        name !== source?.name || input !== undefined || output !== undefined,
    )
  );
}

export function describeTestDataChanges({ testcases, baseCaseCount }: TestDataDraft) {
  const added = testcases.filter(({ source }) => !source).length;
  const removed = baseCaseCount + added - testcases.length;
  const changed = testcases.filter(
    ({ source, name, input, output }) => source && (source.name !== name || input || output),
  ).length;
  return [
    added && `新增 ${added} 组`,
    changed && `修改 ${changed} 组`,
    removed && `删除 ${removed} 组`,
    hasOrderChange(testcases) && '判题顺序已调整',
    `保存后共 ${testcases.length} 组`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function testDataEditRequest(draft: TestDataDraft): EditTestDataRequest {
  return {
    baseDigest: draft.baseDigest,
    testcases: draft.testcases.map(({ name, source, input, output }): EditTestDataTestcase => {
      if (source === undefined) {
        return { name, input: encodeEdit(input) ?? '', output: encodeEdit(output) ?? '' };
      }
      return {
        name,
        sourceName: source.name,
        ...(input === undefined ? {} : { input: encodeTestDataText(input.original, input.text) }),
        ...(output === undefined
          ? {}
          : { output: encodeTestDataText(output.original, output.text) }),
      };
    }),
  };
}

export type TestDataText = Readonly<{
  text: string;
  lineEnding: 'LF' | 'CRLF';
  bom: boolean;
}>;

export type TestDataFileEdit = { original: TestDataText; text: string };

function encodeEdit(edit: TestDataFileEdit | undefined): string | undefined {
  return edit && encodeTestDataText(edit.original, edit.text);
}

export function decodeTestDataText(bytes: Uint8Array): TestDataText | undefined {
  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
  const bom = content.startsWith('\uFEFF');
  if (bom) content = content.slice(1);
  const text = content.replaceAll('\r\n', '\n');
  const crlf = text !== content;
  // CodeMirror 的文档用统一换行存储。混合换行文件无法原样往返。
  if (text.includes('\r') || (crlf && content.replaceAll('\r\n', '').includes('\n'))) {
    return undefined;
  }
  return { text, lineEnding: crlf ? 'CRLF' : 'LF', bom };
}

export function encodeTestDataText(file: TestDataText, text: string): string {
  return (
    (file.bom ? '\uFEFF' : '') + (file.lineEnding === 'CRLF' ? text.replaceAll('\n', '\r\n') : text)
  );
}

export const emptyTestDataFile: TestDataText = { text: '', lineEnding: 'LF', bom: false };

const encoder = new TextEncoder();
export const utf8Size = (text: string) => encoder.encode(text).byteLength;
