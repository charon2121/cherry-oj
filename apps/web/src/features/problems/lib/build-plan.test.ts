import { expect, test } from 'vitest';

import type { AdminProblem } from '@/generated/api';

import { buildTemplate, planFromMaterials, readPlan, validateBuildPlan } from './build-plan';

const problem = {
  allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: '', judgeTemplate: null }],
  samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
} satisfies Pick<AdminProblem, 'allowedLanguages' | 'samples'>;

function completedPlan() {
  const plan = buildTemplate(problem);
  const language = plan.languages[0];
  if (!language) throw new Error('模板应包含初始语言');
  return {
    ...plan,
    generatorSource: 'generate',
    validatorSource: 'validate',
    oracleSource: 'oracle',
    languages: [
      {
        ...language,
        referenceSource: 'correct',
        wrongSolutions: [{ source: 'wrong', witnessCaseName: 'sample-1' }],
      },
    ],
  };
}

test('partially written tools round trip through JSON and materials without becoming executable', () => {
  const plan = { ...buildTemplate(problem), generatorSource: 'int main(){}' };
  expect(readPlan(JSON.stringify(plan))).toEqual({ data: plan });
  expect(validateBuildPlan(plan, problem, 'materials')).toEqual([]);
  expect(validateBuildPlan(plan, problem).map((issue) => issue.field)).toEqual([
    'validatorSource',
    'oracleSource',
    'languages.0.referenceSource',
    'languages.0.wrongSolutions.0.source',
  ]);
  expect(readPlan('{').issue?.field).toBe('json');
  expect(readPlan(JSON.stringify({ ...plan, unknown: true })).issue?.field).toBe('json');
});

test('validates the current sample bindings, oracle, byte lengths and witness before building', () => {
  const plan = completedPlan();
  expect(validateBuildPlan(plan, problem)).toEqual([]);
  expect(validateBuildPlan({ ...plan, oracleSource: '测'.repeat(21846) }, problem)[0]?.field).toBe(
    'oracleSource',
  );
  expect(
    validateBuildPlan(
      { ...plan, cases: plan.cases.map((item) => ({ ...item, oracle: false })) },
      problem,
    )[0]?.field,
  ).toBe('cases.0.oracle');
  expect(
    validateBuildPlan({ ...plan, cases: [...plan.cases, ...plan.cases] }, problem)[0]?.field,
  ).toBe('cases.1.name');
  expect(
    validateBuildPlan(
      { ...plan, cases: plan.cases.map((item) => ({ ...item, sampleOrdinal: 2 })) },
      problem,
    )[0]?.field,
  ).toBe('cases.0.sampleOrdinal');
  expect(
    validateBuildPlan(
      { ...plan, cases: plan.cases.map((item) => ({ ...item, name: 'renamed' })) },
      problem,
    )[0]?.field,
  ).toBe('languages.0.wrongSolutions.0.witnessCaseName');
  expect(validateBuildPlan({ ...plan, answerLanguageId: 'java' }, problem)[0]?.field).toBe(
    'answerLanguageId',
  );
});

test('resuming partial materials leaves absent limits empty and never truncates a larger recipe', () => {
  const references = [{ languageId: 'cpp', referenceSource: 'saved reference' }];
  const recipe = {
    generatorSource: 'generate',
    validatorSource: null,
    oracleSource: null,
    answerLanguageId: null,
    cases: [],
    languages: [{ languageId: 'cpp', wrongSolutions: [], limits: null, solutionPrefix: null }],
  };
  const result = planFromMaterials(problem, { references, authoring: JSON.stringify(recipe) });
  expect(result.data).toMatchObject({
    generatorSource: 'generate',
    validatorSource: '',
    answerLanguageId: '',
    languages: [
      {
        languageId: 'cpp',
        referenceSource: 'saved reference',
        limits: { cpuNs: 0, clockNs: 0, memoryBytes: 0 },
      },
    ],
  });
  expect(readPlan(JSON.stringify(result.data))).toEqual(result);
  expect(
    planFromMaterials(problem, {
      references,
      authoring: JSON.stringify({
        ...recipe,
        cases: Array.from({ length: 65 }, (_, i) => ({
          name: 'case-' + i,
          generatorInput: '',
          oracle: true,
        })),
      }),
    }).issue,
  ).toBeDefined();
});

test('invalid resource limits cannot fall back to a default or hide the wrong field', () => {
  const plan = completedPlan();
  for (const cpuNs of [0, 0.1, 10_000_000_001]) {
    const languages = plan.languages.map((item) => ({
      ...item,
      limits: { ...item.limits, cpuNs },
    }));
    expect(validateBuildPlan({ ...plan, languages }, problem)[0]?.field).toBe(
      'languages.0.limits.cpuNs',
    );
  }
});
