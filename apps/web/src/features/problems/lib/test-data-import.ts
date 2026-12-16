import {
  TEST_DATA_EDIT_FILE_MAX_BYTES,
  TEST_DATA_EDIT_REQUEST_MAX_BYTES,
} from '../api/test-data-files-api';
import {
  decodeTestDataText,
  type DraftTestcase,
  maxTestcases,
  testcaseNamePattern,
  type TestDataDraft,
  testDataEditRequest,
  type TestDataFileEdit,
  utf8Size,
} from './test-data-draft';

async function readFile(file: File): Promise<TestDataFileEdit> {
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new Error('无法读取 ' + file.name + '，请重新选择。');
  }
  const original = decodeTestDataText(new Uint8Array(bytes));
  if (!original)
    throw new Error(file.name + ' 请使用 UTF-8 和统一的 LF 或 CRLF 换行，或改用 ZIP 导入。');
  return { original, text: original.text };
}

/** 保留每对文件首次出现的顺序。整批校验通过前不改动原草稿。 */
export async function appendTestDataFiles(
  draft: TestDataDraft,
  files: File[],
  firstKey: number,
): Promise<TestDataDraft> {
  const names = new Set(draft.testcases.map((item) => item.name));
  const pairs = new Map<string, { input?: File; output?: File }>();
  const tooLarge = '本次改动超过 2 MiB 的保存上限。请分批添加并保存，或用 ZIP 整份导入。';
  let totalBytes = 0;
  for (const file of files) {
    const separator = file.name.lastIndexOf('.');
    const name = file.name.slice(0, separator);
    const extension = file.name.slice(separator);
    if (extension !== '.in' && extension !== '.out')
      throw new Error(file.name + ' 不是 .in 或 .out 文件。');
    if (!testcaseNamePattern.test(name))
      throw new Error(
        file.name + ' 名称需以英文字母或数字开头，限 124 位，可含点、下划线和连字符。',
      );
    if (names.has(name)) throw new Error('测试点 ' + name + ' 已存在。请重命名后添加。');
    const pair = pairs.get(name) ?? {};
    const side = extension === '.in' ? 'input' : 'output';
    if (pair[side]) throw new Error(file.name + ' 文件重复。');
    if (file.size > TEST_DATA_EDIT_FILE_MAX_BYTES)
      throw new Error(file.name + ' 超过 512 KiB，请用 ZIP 整份导入。');
    totalBytes += file.size;
    if (totalBytes > TEST_DATA_EDIT_REQUEST_MAX_BYTES) throw new Error(tooLarge);
    pair[side] = file;
    pairs.set(name, pair);
    if (pairs.size + names.size > maxTestcases)
      throw new Error('每题最多 ' + maxTestcases + ' 组测试点。');
  }

  const testcases: DraftTestcase[] = [...draft.testcases];
  let key = firstKey;
  for (const [name, pair] of pairs) {
    if (!pair.input || !pair.output)
      throw new Error(
        '缺少 ' + name + (pair.input ? '.out' : '.in') + '，请同时选择同名的输入和输出文件。',
      );
    testcases.push({
      key: 'new:' + key++,
      name,
      input: await readFile(pair.input),
      output: await readFile(pair.output),
    });
  }
  const next = { ...draft, testcases };
  // JSON 转义和其他已编辑的文件也计入本次保存的上限。
  if (utf8Size(JSON.stringify(testDataEditRequest(next))) > TEST_DATA_EDIT_REQUEST_MAX_BYTES)
    throw new Error(tooLarge);
  return next;
}
