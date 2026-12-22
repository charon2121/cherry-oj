import { z } from 'zod';

import { problemTextLimits } from '@/generated/problem-text-limits';
import { fitsCodePoints } from '@/lib/source-size';

const keywordLimit = problemTextLimits.keywordCodePoints;

// 题库、管理端与提交记录都按 Unicode 码点限制题名搜索词。
export function problemKeywordError(keyword: string) {
  return fitsCodePoints(keyword.trim(), keywordLimit)
    ? undefined
    : `搜索关键词不能超过 ${keywordLimit} 个字符。`;
}

export const problemKeywordSchema = z
  .string()
  .trim()
  .min(1)
  .refine((keyword) => !problemKeywordError(keyword));
