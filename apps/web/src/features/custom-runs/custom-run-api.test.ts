import { expect, it } from 'vitest';

import { executionLimits } from '@/generated/execution-limits';

import { runSchema } from './custom-run-api';

const result = {
  problemId: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
  languageId: 'cpp',
  status: 'RUNTIME_ERROR',
  cpuNs: 1,
  memoryBytes: 2,
  effectiveLimits: { cpuNs: 10, clockNs: 100, memoryBytes: 20 },
  stdout: { text: '', capturedBytes: 0, truncated: false },
  stderr: { text: '[预置代码]:1\n', capturedBytes: 15, truncated: false },
};

it('keeps the raw count when a CORE location grows in stderr only', () => {
  expect(runSchema.parse(result)).toEqual(result);
  expect(runSchema.safeParse({ ...result, stdout: result.stderr }).success).toBe(false);
});

it('validates both the display bytes and the captured count of rewritten diagnostics', () => {
  const parse = (text: string, capturedBytes = 15) =>
    runSchema.safeParse({ ...result, stderr: { text, capturedBytes, truncated: true } }).success;
  const limit = '🌸'.repeat(executionLimits.outputBytes / 4);
  expect(parse(limit)).toBe(true);
  expect(parse(limit + 'x')).toBe(false);
  expect(parse('\ud800')).toBe(false);
  expect(parse('', -1)).toBe(false);
});
