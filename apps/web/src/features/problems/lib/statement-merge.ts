import type { ProblemDifficulty } from '@/generated/api';

import type { SampleContent, StatementMarkdown } from './statement-sections';

type Statement = StatementMarkdown & {
  title: string;
  difficulty: ProblemDifficulty;
  tags: string[];
  samples: SampleContent[];
};

export type StatementField = keyof Statement;
export type StatementChoices = Partial<Record<StatementField, 'local' | 'remote'>>;

const fields: StatementField[] = [
  'title',
  'statementMarkdown',
  'inputDescriptionMarkdown',
  'outputDescriptionMarkdown',
  'constraintsMarkdown',
  'hintMarkdown',
  'difficulty',
  'tags',
  'samples',
];

function comparable(values: Statement, name: StatementField) {
  // 样例没有跨窗口的稳定标识。整组比较、整组选择，保留顺序和输入输出的原始空白。
  if (name === 'samples')
    return JSON.stringify(values.samples.map((s) => [s.input, s.output, s.explanationMarkdown]));
  if (name === 'tags') return JSON.stringify(values.tags);
  return values[name];
}

// 仅一端修改时预选该端。两端改成不同内容时必须逐项选择，不能靠版本号覆盖。
export function compareStatement(base: Statement, local: Statement, remote: Statement) {
  return fields.flatMap((field) => {
    const ours = comparable(local, field);
    const theirs = comparable(remote, field);
    if (ours === theirs) return [];
    const original = comparable(base, field);
    const preferred: StatementChoices[StatementField] =
      ours === original ? 'remote' : theirs === original ? 'local' : undefined;
    return [{ field, localChanged: ours !== original, preferred }];
  });
}

export function mergeStatement<T extends Statement>(
  local: T,
  remote: T,
  keepLocal: ReadonlySet<StatementField>,
): T {
  const merged = { ...remote };
  function retain<K extends StatementField>(key: K) {
    merged[key] = local[key];
  }
  keepLocal.forEach(retain);
  return merged;
}
