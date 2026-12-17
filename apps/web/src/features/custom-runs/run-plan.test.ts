import { describe, expect, it } from 'vitest';

import { CUSTOM, inputsChanged, runPlan } from './run-plan';

const first = { key: 'sample-1', name: '样例 1', input: '1', expected: '2' };
const second = { key: 'sample-2', name: '样例 2', input: '', expected: '' };
const samples = [first, second];

describe('custom run scope', () => {
  it('keeps the original batch order and skips only an empty optional custom case', () => {
    expect(runPlan(samples, '', CUSTOM, 'all').cases).toEqual(samples);
    const batch = runPlan(samples, '  \n', first.key, 'all');
    expect(batch.cases.map((item) => item.input)).toEqual(['1', '', '  \n']);
    expect(batch.label).toContain('自定义');
    expect(runPlan([], '', CUSTOM, 'all').cases).toMatchObject([{ key: CUSTOM, input: '' }]);
  });

  it('runs only the selected sample or an explicitly selected empty custom input', () => {
    const plan = runPlan(samples, 'untouched', second.key, 'current');
    expect(plan.cases).toEqual([second]);
    expect(plan.label).toBe('仅样例 2');
    const own = runPlan(samples, '', CUSTOM, 'current');
    expect(own.cases).toEqual([{ key: CUSTOM, name: '自定义', input: '' }]);
    expect(own.description).toContain('空输入');
  });

  it('checks the UTF-8 size only of cases included in this run', () => {
    const oversized = '测'.repeat(22_000);
    expect(runPlan(samples, oversized, first.key, 'current').tooLarge).toBeUndefined();
    expect(runPlan(samples, oversized, first.key, 'all').tooLarge?.key).toBe(CUSTOM);
    expect(runPlan(samples, 'x'.repeat(65_536), CUSTOM, 'current').tooLarge).toBeUndefined();
  });

  it('compares the frozen inputs and expected output within their original scope', () => {
    const single = { scope: 'current' as const, cases: [first] };
    expect(inputsChanged(single, samples, 'unrelated')).toBe(false);
    expect(inputsChanged(single, [{ ...first, expected: '9' }], '')).toBe(true);
    expect(inputsChanged(single, [second], '')).toBe(true);
    expect(inputsChanged({ scope: 'all', cases: samples }, samples, 'new')).toBe(true);
  });
});
