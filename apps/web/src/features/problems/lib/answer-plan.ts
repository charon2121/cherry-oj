import type { AnswerCases, AnswerPlan } from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';

import { newBuildLanguage, unitFields } from './build-plan';
import { testcaseNamePattern, utf8Size } from './test-data-draft';

export type AnswerDraft = Pick<AnswerPlan, 'cases' | 'languageId' | 'limits'> & {
  sources: Record<string, string>;
  selected?: number;
  updateDigest?: string;
  limitsEdited?: boolean;
};

export const answerTextMaxBytes = authoringLimits.trialBytes;
export const maxAnswerCases = authoringLimits.buildCases;

export function newAnswerDraft(id: string): AnswerDraft {
  return { languageId: id, cases: [], sources: {}, limits: newBuildLanguage(id, '').limits };
}

function nameError(name: string, seen: Set<string>) {
  if (!testcaseNamePattern.test(name))
    return '名称须以字母或数字开头，限 124 位，可含点、下划线和连字符。';
  if (seen.has(name)) return '测试点名称重复。';
  seen.add(name);
  return undefined;
}

function validateNewNames(added: { name: string }[], existing: AnswerCases) {
  if (added.length + existing.length > maxAnswerCases)
    throw new Error(`每次最多生成 ${maxAnswerCases} 组答案。`);
  const names = new Set(existing.map((item) => item.name));
  for (const { name } of added) {
    const error = nameError(name, names);
    if (error) throw new Error(name + '.in · ' + error);
  }
}

export async function readAnswerFiles(files: File[], existing: AnswerCases): Promise<AnswerCases> {
  const inputs = files.map((file) => {
    if (!file.name.endsWith('.in')) throw new Error(file.name + ' 需要是 .in 文件。');
    return { file, name: file.name.slice(0, -3) };
  });
  validateNewNames(inputs, existing);
  const added: AnswerCases = [];
  // 文件全部通过后再加入草稿。保留换行和 BOM，拒绝替换损坏字符。
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  for (const { file, name } of inputs) {
    if (file.size > answerTextMaxBytes)
      throw new Error(`${file.name} 超过 ${answerTextMaxBytes / 1024} KiB。`);
    try {
      added.push({ name, input: decoder.decode(await file.arrayBuffer()) });
    } catch {
      throw new Error('无法读取 ' + file.name + '，请检查文件和 UTF-8 编码。');
    }
  }
  return added;
}

// 文件可以在列表里暂存，期间标程草稿可能已在其他入口修改。转入时以最新草稿为准。
export function appendAnswerInputs(draft: AnswerDraft, inputs: AnswerCases): AnswerDraft {
  validateNewNames(inputs, draft.cases);
  return { ...draft, cases: [...draft.cases, ...inputs], selected: draft.cases.length };
}

export type AnswerIssue =
  | { field: 'cases' | 'referenceSource'; message: string }
  | { field: 'name' | 'input'; index: number; message: string }
  | { field: 'limits'; key: keyof typeof unitFields; message: string };

export function validateAnswers(plan: AnswerPlan): AnswerIssue | undefined {
  if (plan.cases.length < 1 || plan.cases.length > maxAnswerCases)
    return { field: 'cases', message: `请选择或填写 1 至 ${maxAnswerCases} 组输入。` };
  const names = new Set<string>();
  for (const [index, item] of plan.cases.entries()) {
    const error = nameError(item.name, names);
    if (error) return { field: 'name', index, message: '第 ' + (index + 1) + ' 组 · ' + error };
    if (utf8Size(item.input) > answerTextMaxBytes)
      return {
        field: 'input',
        index,
        message: `${item.name}.in 超过 ${answerTextMaxBytes / 1024} KiB。`,
      };
  }
  if (!plan.referenceSource.trim())
    return { field: 'referenceSource', message: '请填写或载入标准程序。' };
  if (utf8Size(plan.referenceSource) > authoringLimits.sourceBytes)
    return {
      field: 'referenceSource',
      message: `标准程序超过 ${authoringLimits.sourceBytes / 1024} KiB。`,
    };
  for (const field of Object.keys(unitFields) as (keyof typeof unitFields)[]) {
    const value = plan.limits[field];
    const { scale, max, label } = unitFields[field];
    if (!Number.isSafeInteger(value) || value <= 0 || value > scale * max)
      return {
        field: 'limits',
        key: field,
        message: label + '须大于 0 且不超过 ' + max + '，请检查精度。',
      };
  }
  if (utf8Size(JSON.stringify(plan)) > authoringLimits.jobBytes - 128)
    return {
      field: 'cases',
      message: `请求超过 ${authoringLimits.jobBytes / 1_048_576} MiB，请减少输入。`,
    };
  return undefined;
}
