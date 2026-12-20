import { z } from 'zod';

import type { AdminProblem, LanguagePlan } from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';
import { utf8Size } from '@/lib/source-size';

import {
  type AuthoringPlan as BuildPlan,
  authoringPlanSchema,
  editablePlanSchema,
  materialPlanSchema,
} from '../api/authoring-api';
import type { MaterialDraft } from '../api/problem-package-api';

export const toolLabels = {
  generatorSource: '生成器',
  validatorSource: '输入校验器',
  oracleSource: '独立核对解',
} as const;

export const unitFields = {
  cpuNs: { label: 'CPU 时间（秒）', scale: 1_000_000_000, max: authoringLimits.cpuNs / 1e9 },
  clockNs: { label: '墙钟时间（秒）', scale: 1_000_000_000, max: authoringLimits.clockNs / 1e9 },
  memoryBytes: {
    label: '内存（MiB）',
    scale: 1_048_576,
    max: authoringLimits.memoryBytes / 1_048_576,
  },
} as const;

export function newBuildLanguage(languageId: string, witnessCaseName: string): LanguagePlan {
  return {
    languageId,
    limits: { cpuNs: 1_000_000_000, clockNs: 3_000_000_000, memoryBytes: 268_435_456 },
    referenceSource: '',
    wrongSolutions: [{ source: '', witnessCaseName }],
  };
}

export function buildTemplate(
  problem: Pick<AdminProblem, 'allowedLanguages' | 'samples'>,
): BuildPlan {
  const cases = problem.samples.map(({ ordinal }) => ({
    name: `sample-${ordinal}`,
    generatorInput: '',
    oracle: true,
    sampleOrdinal: ordinal,
  }));
  return {
    generatorSource: '',
    validatorSource: '',
    oracleSource: '',
    answerLanguageId: problem.allowedLanguages[0]?.id ?? '',
    cases,
    languages: problem.allowedLanguages
      .slice(0, authoringLimits.buildLanguages)
      .map(({ id }) => newBuildLanguage(id, cases[0]?.name ?? '')),
  };
}

export type PlanIssue = { field: string; message: string };
type ParsedPlan = { data: BuildPlan; issue?: never } | { issue: PlanIssue; data?: never };

function invalid(field: string, message: string): ParsedPlan {
  return { issue: { field, message } };
}

export function readPlan(json: string): ParsedPlan {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return invalid('json', 'JSON 格式错误，请检查括号、引号和逗号。');
  }
  const parsed = editablePlanSchema.safeParse(raw);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.join('.') || '根对象';
    return invalid('json', `无法切换到表单，请检查 JSON 中的 ${path} 字段、类型和数量。`);
  }
  return { data: parsed.data };
}

// 题包允许缺少工具源码、标程、限额或错误解。只复制单次验题使用的字段，原材料保持不变。
const savedRecipe = z.object({
  generatorSource: z.string().nullable(),
  validatorSource: z.string().nullable(),
  oracleSource: z.string().nullable(),
  answerLanguageId: z.string().nullable(),
  cases: editablePlanSchema.shape.cases,
  languages: z
    .array(
      z.object({
        languageId: z.string(),
        wrongSolutions: z
          .array(editablePlanSchema.shape.languages.element.shape.wrongSolutions.element)
          .max(authoringLimits.wrongSolutions),
        limits: authoringPlanSchema.shape.languages.element.shape.limits.nullable(),
      }),
    )
    .max(authoringLimits.buildLanguages),
});

export function planFromMaterials(
  problem: Pick<AdminProblem, 'allowedLanguages' | 'samples'>,
  material: Pick<MaterialDraft, 'authoring' | 'references'>,
): ParsedPlan {
  const base = buildTemplate(problem);
  const source = (id: string) =>
    material.references.find((item) => item.languageId === id)?.referenceSource ?? '';
  const fromTemplate = base.languages.map((item) => ({
    ...item,
    referenceSource: source(item.languageId),
  }));
  // 此处只接受服务端已解析并重新序列化的材料，不读取未保存的手写 JSON。
  const recipe = savedRecipe.nullable().safeParse(JSON.parse(material.authoring));
  if (!recipe.success)
    return invalid(
      'json',
      `本次验题最多支持 ${authoringLimits.buildCases} 个测试点、${authoringLimits.buildLanguages} 门语言。请在出题材料中核对生成方案。`,
    );
  const saved = recipe.data;
  if (!saved) return { data: { ...base, languages: fromTemplate } };
  const languages = saved.languages.map((item) => ({
    languageId: item.languageId,
    referenceSource: source(item.languageId),
    limits: item.limits ?? { cpuNs: 0, clockNs: 0, memoryBytes: 0 },
    wrongSolutions: item.wrongSolutions.length
      ? item.wrongSolutions
      : [{ source: '', witnessCaseName: saved.cases[0]?.name ?? '' }],
  }));
  return {
    data: {
      generatorSource: saved.generatorSource ?? '',
      validatorSource: saved.validatorSource ?? '',
      oracleSource: saved.oracleSource ?? '',
      answerLanguageId: saved.answerLanguageId ?? '',
      cases: saved.cases,
      languages: languages.length ? languages : fromTemplate,
    },
  };
}

const fieldNames: Record<string, string> = {
  ...toolLabels,
  name: '测试点名称',
  generatorInput: '生成器输入',
  sampleOrdinal: '关联样例',
  expectedOutput: '预期输出',
  referenceSource: '参考解法',
  source: '错误解法',
  languageId: '验题语言',
  answerLanguageId: '答案语言',
  witnessCaseName: '见证测试点',
  cases: '测试点',
  languages: '验题语言',
  wrongSolutions: '错误解法',
};

const trialTooLong = (value: string) => utf8Size(value) > authoringLimits.trialBytes;

export function sampleBuildIssue(sample: AdminProblem['samples'][number]) {
  if (!sample.output.trim()) return '输出缺少非空白字符';
  if (trialTooLong(sample.input) || trialTooLong(sample.output))
    return `输入或输出超过 ${authoringLimits.trialBytes / 1024} KiB`;
  return undefined;
}

export function validateBuildPlan(
  plan: BuildPlan,
  problem: Pick<AdminProblem, 'allowedLanguages' | 'samples'>,
  destination: 'materials' | 'build' = 'build',
): PlanIssue[] {
  const building = destination === 'build';
  const issues = new Map<string, string>();
  function report(field: string, message: string) {
    issues.set(field, message);
  }
  const parsed = (building ? authoringPlanSchema : materialPlanSchema).safeParse(plan);
  for (const { path } of parsed.error?.issues ?? []) {
    const key = String(path.at(-1));
    const field = path.join('.');
    if (key === 'cpuNs' || key === 'clockNs' || key === 'memoryBytes') {
      const { label, max } = unitFields[key];
      report(field, `${label}须大于 0 且不超过 ${max}，换算后须为整数。`);
    } else if (key === 'name') {
      report(field, '测试点名称须以小写字母开头，仅用小写字母、数字和连字符，最多 63 位。');
    } else if (key === 'cases') {
      report(field, `请设置 1 至 ${authoringLimits.buildCases} 个测试点。`);
    } else {
      report(field, `请检查${fieldNames[key] ?? key}，确保已填写且未超出长度限制。`);
    }
  }
  function checkSource(
    field: string,
    label: string,
    value: string,
    maxBytes: number = authoringLimits.sourceBytes,
  ) {
    if (!building && value === '') return;
    if (!value.trim()) report(field, `${label}不能为空。`);
    else if (utf8Size(value) > maxBytes) report(field, `${label}超过 ${maxBytes / 1024} KiB。`);
  }
  for (const field of Object.keys(toolLabels) as (keyof typeof toolLabels)[]) {
    checkSource(field, toolLabels[field], plan[field]);
  }
  const names = new Set<string>();
  const samples = new Set<number>();
  for (const [index, item] of plan.cases.entries()) {
    const prefix = `cases.${index}.`;
    if (names.has(item.name)) report(prefix + 'name', '测试点名称不能重复。');
    names.add(item.name);
    if (trialTooLong(item.generatorInput))
      report(
        prefix + 'generatorInput',
        `传给生成器的参数超过 ${authoringLimits.trialBytes / 1024} KiB。`,
      );
    if (item.sampleOrdinal !== undefined) {
      const sample = problem.samples.find(({ ordinal }) => ordinal === item.sampleOrdinal);
      if (!sample || samples.has(sample.ordinal)) {
        report(prefix + 'sampleOrdinal', '关联样例不存在或已绑定到其他测试点。');
      } else {
        samples.add(sample.ordinal);
        if (item.expectedOutput !== undefined && item.expectedOutput !== sample.output)
          report(prefix + 'expectedOutput', '预期输出与关联样例不一致。');
        const issue = sampleBuildIssue(sample);
        if (building && issue)
          report(
            prefix + 'sampleOrdinal',
            '样例 ' + sample.ordinal + issue + '，请先核对题面样例。',
          );
      }
    } else if (building && !item.oracle && item.expectedOutput === undefined) {
      report(prefix + 'expectedOutput', '请填写预期输出、关联样例或使用独立核对解。');
    }
    if (item.expectedOutput !== undefined)
      checkSource(
        prefix + 'expectedOutput',
        '预期输出',
        item.expectedOutput,
        authoringLimits.trialBytes,
      );
  }
  if (building) {
    const missing = problem.samples.filter((sample) => !samples.has(sample.ordinal));
    if (!problem.samples.length) report('cases', '请先在题面中添加并保存样例。');
    else if (problem.samples.length > authoringLimits.buildCases)
      report(
        'cases',
        `自动验题最多支持 ${authoringLimits.buildCases} 组样例，请改用手动准备测试数据。`,
      );
    else if (missing.length)
      report('cases', `尚有 ${missing.length} 组样例未绑定，请先关联样例 ${missing[0]?.ordinal}。`);
    if (plan.cases.length && !plan.cases.some((item) => item.oracle))
      report('cases.0.oracle', '至少一个测试点要使用独立核对解。');
  }
  if (!plan.languages.some((item) => item.languageId === plan.answerLanguageId))
    report('answerLanguageId', '请选择参与验题的答案语言。');
  const languages = new Set<string>();
  for (const [index, item] of plan.languages.entries()) {
    const prefix = `languages.${index}.`;
    if (
      languages.has(item.languageId) ||
      !problem.allowedLanguages.some((lang) => lang.id === item.languageId)
    )
      report(prefix + 'languageId', '验题语言未配置或重复，请移除后重新选择。');
    languages.add(item.languageId);
    checkSource(prefix + 'referenceSource', '参考解法', item.referenceSource);
    for (const [position, wrong] of item.wrongSolutions.entries()) {
      const target = prefix + `wrongSolutions.${position}.`;
      checkSource(target + 'source', '错误解法', wrong.source);
      if (!building && wrong.source === '') continue;
      if (!names.has(wrong.witnessCaseName))
        report(target + 'witnessCaseName', '请选择能使这份错误解法出错的测试点。');
    }
  }
  return Array.from(issues, ([field, message]) => {
    const [group, index, section, position] = field.split('.');
    const language = plan.languages[Number(index)];
    const prefix =
      group === 'cases' && index !== undefined
        ? `测试点 ${Number(index) + 1} · `
        : group === 'languages' && language
          ? `${problem.allowedLanguages.find((item) => item.id === language.languageId)?.displayName ?? language.languageId}${section === 'wrongSolutions' ? ' 第' + (Number(position) + 1) + '份' : ''} · `
          : '';
    return { field, message: prefix + message };
  });
}
