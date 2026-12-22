import { z } from 'zod';

import type { ProblemCodeMode } from '@/generated/api';
import { languageIdPattern } from '@/generated/states';

import languageCatalog from '../../../../../contracts/languages.json';

/**
 * 语言编号只核对格式：平台支持哪些语言、显示成什么名字都由服务端决定
 * （contracts/languages.json 与 problem-service 的语言表），前端不维护语言名单。
 */
export const languageIdSchema = z.string().regex(languageIdPattern);

/** 编辑器语法：认得的语言给高亮，其余退回纯文本，新语言不改前端也能用。 */
export type EditorSyntax = 'cpp' | 'python' | 'java' | 'plain';

// 同一种语言的不同运行时可以共用高亮。新文件类型未配高亮时仍能作答。
const syntaxByExtension: Record<string, EditorSyntax> = {
  c: 'cpp',
  cpp: 'cpp',
  py: 'python',
  java: 'java',
};

export function editorSyntax(languageId: string | undefined): EditorSyntax {
  const name = filesByLanguage.get(languageId ?? '')?.driverFile;
  const extension = name?.split('.').at(-1);
  return extension && Object.hasOwn(syntaxByExtension, extension)
    ? (syntaxByExtension[extension] ?? 'plain')
    : 'plain';
}

// 未知语言交给服务端校验，允许旧版前端使用新部署的语言目录。
export function canBeLimitBase(id: string): boolean {
  const catalog: Record<string, { limitModel?: { baseEligible: boolean } }> =
    languageCatalog.languages;
  const entry = catalog[id];
  return entry === undefined || entry.limitModel?.baseEligible === true;
}

const filesByLanguage = new Map<string, { driverFile: string; solutionFile: string | null }>(
  Object.entries(languageCatalog.languages).map(([id, language]) => [id, language.files]),
);

/** 文件名沿用跨语言契约；未知语言导出纯文本，不据此限制服务端的可用语言。 */
export function sourceFileName(languageId: string, codeMode: ProblemCodeMode): string {
  const files = filesByLanguage.get(languageId);
  if (!files) return 'solution.txt';
  return codeMode === 'CORE' ? (files.solutionFile ?? 'solution.txt') : files.driverFile;
}

type LanguageOption = { id: string; displayName: string };

/**
 * 题目作答用的语言。调用方将作答范围限定为用户所选的语言，
 * 自测与正式提交共享这份范围，避免各自维护选择状态。
 */
export function problemLanguage<T extends LanguageOption>(problem: {
  allowedLanguages: readonly T[];
}): T | undefined {
  return problem.allowedLanguages[0];
}

/** 按题目开放的语言把编号换成显示名；找不到时直接显示编号，不猜名字。 */
export function languageName(
  problem: { allowedLanguages: readonly LanguageOption[] },
  languageId: string,
): string {
  return problem.allowedLanguages.find((item) => item.id === languageId)?.displayName ?? languageId;
}

export function driverSkeleton(languageId: string): string | undefined {
  const files = filesByLanguage.get(languageId);
  if (!files?.solutionFile) return;
  const { driverFile, solutionFile } = files;
  if (driverFile.endsWith('.c'))
    return `#include "${solutionFile}"\n\nint main(void) {\n    // 读入数据，调用用户函数，输出结果\n}\n`;
  if (driverFile.endsWith('.cpp'))
    return `#include "${solutionFile}"\n\nint main() {\n    // 读入数据，调用 Solution 的方法，输出结果\n}\n`;
  if (driverFile.endsWith('.py') && /^[a-zA-Z_]\w*\.py$/.test(solutionFile))
    return `from ${solutionFile.slice(0, -3)} import Solution\n\n# 读入数据，调用 Solution 的方法，输出结果\n`;
  if (/^[a-zA-Z_]\w*\.java$/.test(driverFile))
    return `public class ${driverFile.slice(0, -5)} {\n    public static void main(String[] args) {\n        // 读入数据，调用 Solution 的方法，输出结果\n    }\n}\n`;
  return undefined;
}
