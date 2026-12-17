import type { CustomRunData, SubmissionData } from '@/generated/api';

/**
 * 一组自测输入的结论：判定码与正式提交同一套（AC、WA、CE…），名称也就同一套。
 * RAN：没有预期输出（自定义输入），只说运行完成；UNCHECKED：输出被截断，无法比对。
 */
export type CaseVerdict = NonNullable<SubmissionData['verdict']> | 'RAN' | 'UNCHECKED';

type TokenRange = { from: number; to: number };
type TokenDifference = {
  ordinal: number;
  actual: TokenRange | undefined;
  expected: TokenRange | undefined;
};

function tokenRange(match: RegExpExecArray | undefined): TokenRange | undefined {
  if (!match) return undefined;
  return { from: match.index, to: match.index + match[0].length };
}

/** 与默认判题规则一样按空白分词。编辑器把 CRLF 存为一个换行，因此先统一定位坐标。 */
export function firstTokenDifference(
  actual: string,
  expected: string,
): TokenDifference | undefined {
  const got = actual.replace(/\r\n/g, '\n').matchAll(/\S+/gu);
  const want = expected.replace(/\r\n/g, '\n').matchAll(/\S+/gu);
  for (let ordinal = 1; ; ordinal++) {
    const a = got.next().value;
    const b = want.next().value;
    if (!a && !b) return undefined;
    if (a?.[0] !== b?.[0]) {
      return { ordinal, actual: tokenRange(a), expected: tokenRange(b) };
    }
  }
}

export function sameTokens(actual: string, expected: string) {
  return firstTokenDifference(actual, expected) === undefined;
}

export function caseVerdict(value: CustomRunData, expected: string | undefined): CaseVerdict {
  switch (value.status) {
    case 'COMPILE_ERROR':
      return 'CE';
    case 'RUNTIME_ERROR':
      return 'RE';
    case 'TIME_LIMIT_EXCEEDED':
      return 'TLE';
    case 'MEMORY_LIMIT_EXCEEDED':
      return 'MLE';
    case 'OUTPUT_LIMIT_EXCEEDED':
      return 'OLE';
    case 'COMPLETED':
      if (expected === undefined) return 'RAN';
      if (value.stdout?.truncated) return 'UNCHECKED';
      return sameTokens(value.stdout?.text ?? '', expected) ? 'AC' : 'WA';
  }
}
