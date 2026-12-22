import { executionLimits } from '@/generated/execution-limits';
import { utf8Size } from '@/lib/source-size';

export type RunCase = { key: string; name: string; input: string; expected?: string };
export type RunScope = 'all' | 'current';
export const CUSTOM = 'custom';

export function inputsChanged(
  attempt: { cases: RunCase[]; scope: RunScope },
  samples: RunCase[],
  custom: string,
) {
  if (attempt.scope === 'all') {
    const count = samples.length + Number(custom !== '' || !samples.length);
    if (count !== attempt.cases.length) return true;
  }
  return attempt.cases.some((item) => {
    if (item.key === CUSTOM) return item.input !== custom;
    const sample = samples.find((candidate) => candidate.key === item.key);
    return sample?.input !== item.input || sample.expected !== item.expected;
  });
}

/** 展示的范围、快捷键和按钮共用同一次选择结果，空字符串也是合法的单次输入。 */
export function runPlan(samples: RunCase[], custom: string, caseKey: string, scope: RunScope) {
  const sample = samples.find((item) => item.key === caseKey);
  const own: RunCase = { key: CUSTOM, name: '自定义', input: custom };
  const current = sample ?? own;
  const onlyCurrent = scope === 'current' || samples.length === 0;
  const includeCustom = custom !== '' || samples.length === 0;
  const cases = onlyCurrent ? [current] : includeCustom ? [...samples, own] : samples;
  const allLabel = `全部样例（${samples.length}）${includeCustom ? '与自定义' : ''}`;
  const label = onlyCurrent
    ? `仅${current.name}`
    : includeCustom
      ? `样例 ${samples.length} 组 + 自定义`
      : `全部样例 (${samples.length})`;
  const description = onlyCurrent
    ? `仅运行${sample?.name ?? (custom === '' ? '自定义空输入' : '自定义输入')}。`
    : !sample && !includeCustom
      ? '自定义输入为空，运行将执行全部样例。'
      : `运行${allLabel}。`;
  const tooLarge = cases.find((item) => utf8Size(item.input) > executionLimits.inputBytes);
  return { sample, current, cases, label, allLabel, description, tooLarge };
}
