import { expect, test } from 'vitest';

import type { ProblemLanguageLimits } from '@/generated/api';

import { limitFields, parseLimits, problemLimitSource } from './problem-language-limits';

const limit: ProblemLanguageLimits = {
  languageId: 'cpp',
  limitSource: 'BASE',
  method: 'MANUAL',
  cpuNs: 1,
  memoryBytes: 1,
  clockNs: 1,
  calibrationId: 'id',
  cpuCapped: false,
  memoryCapped: false,
  unavailableReason: null,
};

test('manual units round-trip the exact values from the server', () => {
  for (const memoryBytes of [1, 256 * 1024 * 1024, 1_073_741_823]) {
    const fields = limitFields({ ...limit, memoryBytes });
    expect(parseLimits(fields).values).toEqual({ cpuNs: 1, memoryBytes, clockNs: 1 });
  }
  expect(parseLimits(limitFields(undefined)).values).toEqual({
    cpuNs: 1_000_000_000,
    memoryBytes: 268435456,
    clockNs: null,
  });
});

test('blank automatic clock and zero have different semantics', () => {
  const fields = limitFields(undefined);
  for (const value of [
    '0',
    '-1',
    '0.0000001',
    '1.0000000000000001',
    '1e9',
    '4s',
    '9007199254740992',
  ]) {
    for (const key of ['cpuMs', 'clockMs', 'memoryMib']) {
      expect(parseLimits({ ...fields, [key]: value }).values).toBeNull();
    }
  }
  expect(
    parseLimits({ ...fields, cpuMs: '1000.001', clockMs: '2500.5', memoryMib: '128.5' }).values,
  ).toEqual({ cpuNs: 1_000_001_000, clockNs: 2_500_500_000, memoryBytes: 134742016 });
});

test('a derived value identifies the source without suggesting an independent run', () => {
  expect(problemLimitSource(limit)).toBe('基准 · 手动');
  expect(problemLimitSource({ ...limit, limitSource: 'DERIVED', method: 'BENCHMARK' })).toBe(
    '由标定基准推导',
  );
  expect(problemLimitSource({ ...limit, method: null })).toBe('基准');
});
