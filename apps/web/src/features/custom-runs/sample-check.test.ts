import { describe, expect, it } from 'vitest';

import type { CustomRunData } from '@/generated/api';

import { caseVerdict, firstTokenDifference, sameTokens } from './sample-check';

function run(status: CustomRunData['status'], text = '', truncated = false): CustomRunData {
  return {
    problemId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772',
    languageId: 'cpp',
    status,
    stdout: { text, capturedBytes: text.length, truncated },
    effectiveLimits: { cpuNs: 1, memoryBytes: 1, clockNs: 1 },
  };
}

describe('sample comparison', () => {
  it('ignores how whitespace is laid out, like the judge default', () => {
    expect(sameTokens('3', '3\n')).toBe(true);
    expect(sameTokens('1  2\r\n', '1 2\n')).toBe(true);
    expect(sameTokens('1\n2\n', '1 2')).toBe(true);
    expect(sameTokens('  \n', '')).toBe(true);
  });

  it('fails on different, missing or extra tokens', () => {
    expect(sameTokens('4\n', '3\n')).toBe(false);
    expect(sameTokens('1\n', '1 2\n')).toBe(false);
    expect(sameTokens('12', '1 2')).toBe(false);
    expect(sameTokens('', '3')).toBe(false);
  });

  it('locates the first unequal tokens in each editor after line-ending normalization', () => {
    expect(firstTokenDifference(' 1\r\n☕\t 🟠 3', '1 ☕\n 12 4')).toEqual({
      ordinal: 3,
      actual: { from: 6, to: 8 },
      expected: { from: 5, to: 7 },
    });
    expect(firstTokenDifference('1\n 2 \t', '1\u30002')).toBeUndefined();
  });

  it('only marks tokens that exist for missing, extra and empty output', () => {
    expect(firstTokenDifference('   ', '0')).toEqual({
      ordinal: 1,
      actual: undefined,
      expected: { from: 0, to: 1 },
    });
    const prefix = 'a '.repeat(8_000);
    expect(firstTokenDifference(prefix + 'b', prefix)).toEqual({
      ordinal: 8_001,
      actual: { from: 16_000, to: 16_001 },
      expected: undefined,
    });
  });

  it('judges only completed runs that have an expected output and a full stdout', () => {
    expect(caseVerdict(run('COMPLETED', '3\n'), '3')).toBe('AC');
    expect(caseVerdict(run('COMPLETED', '4\n'), '3')).toBe('WA');
    expect(caseVerdict(run('COMPLETED', '3\n'), undefined)).toBe('RAN');
    expect(caseVerdict(run('COMPLETED', '3', true), '3')).toBe('UNCHECKED');
    expect(caseVerdict(run('COMPILE_ERROR'), '3')).toBe('CE');
    expect(caseVerdict(run('RUNTIME_ERROR'), '3')).toBe('RE');
    expect(caseVerdict(run('TIME_LIMIT_EXCEEDED'), '3')).toBe('TLE');
  });
});
