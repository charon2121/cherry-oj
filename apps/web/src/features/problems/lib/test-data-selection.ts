import type { AnswerCases } from '@/generated/api';

import { getTestDataFile } from '../api/test-data-files-api';
import { answerTextMaxBytes, maxAnswerCases } from './answer-plan';
import type { DraftTestcase } from './test-data-draft';

export function selectionBlock(items: DraftTestcase[]) {
  if (items.length > maxAnswerCases) return '每次最多更新 64 组答案。';
  const tooLarge = items.find(({ source }) => source && source.inputBytes > answerTextMaxBytes);
  if (tooLarge) return tooLarge.name + '.in 超过 64 KiB。';
  return undefined;
}

// 更新答案要求同名输入逐字节相同。保留 .in 的原始字符，包括换行和 BOM。
export async function readSelection(
  problemId: string,
  digest: string,
  names: string[],
  signal: AbortSignal,
) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const cases: AnswerCases = [];
  const read = async (name: string) => {
    const bytes = await getTestDataFile(problemId, name + '.in', digest, signal);
    if (bytes.byteLength > answerTextMaxBytes) throw new Error(name + '.in 超过 64 KiB。');
    try {
      return { name, input: decoder.decode(bytes) };
    } catch {
      throw new Error(name + '.in 不是有效的 UTF-8 文件。');
    }
  };
  // 限制同时读取的文件数，结果仍然按题目的判题顺序进入草稿。
  for (let i = 0; i < names.length; i += 4) {
    signal.throwIfAborted();
    cases.push(...(await Promise.all(names.slice(i, i + 4).map(read))));
  }
  return cases;
}
