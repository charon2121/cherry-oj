import { describe, expect, it } from 'vitest';

import { configSchema, dataVerificationSchema, driverVerificationSchema } from './schemas';

const profile = {
  id: crypto.randomUUID(),
  name: '模型',
  model: 'demo',
  baseUrl: 'https://api.example.test/v1',
  hasApiKey: true,
  available: true,
};

describe('验证回执', () => {
  const counts = { total: 4, executed: 3, passed: 1, unconfirmed: 1, skipped: 0 };
  const data = {
    runId: crypto.randomUUID(),
    kind: 'ORACLE',
    target: 'EXAMPLES',
    passed: false,
    stale: false,
    counts,
    reason: '答案不一致。',
    failedOrdinals: [1, 3],
  };

  it('只允许列出自编用例中已经执行且未通过的序号', () => {
    expect(dataVerificationSchema.parse(data)).toEqual(data);
    for (const failedOrdinals of [[3], [1, 1], [3, 1], [3, 5], [1, 2, 3]]) {
      expect(dataVerificationSchema.safeParse({ ...data, failedOrdinals }).success).toBe(false);
    }
    for (const target of ['CURRENT', 'CANDIDATE']) {
      expect(dataVerificationSchema.safeParse({ ...data, target }).success).toBe(false);
      expect(
        dataVerificationSchema.safeParse({ ...data, target, failedOrdinals: [] }).success,
      ).toBe(true);
    }
  });

  it('只有已成功应用的候选能同时标明历史通过与当前过期', () => {
    const receipt = {
      ...data,
      counts: { ...counts, executed: 4, passed: 4, unconfirmed: 0 },
      passed: true,
      stale: true,
      failedOrdinals: [],
      reason: '候选已应用。',
      target: 'CANDIDATE',
    };
    expect(dataVerificationSchema.parse(receipt)).toEqual(receipt);
    for (const patch of [
      { target: 'EXAMPLES' },
      { target: 'CURRENT' },
      { counts },
      { reason: null },
    ]) {
      expect(dataVerificationSchema.safeParse({ ...receipt, ...patch }).success).toBe(false);
    }
  });

  it('局部全过仍须按最初范围完整复验，原组号和计数不能越界', () => {
    const coverage = {
      originalTotal: 8,
      originalOrdinals: [5, 6, 7],
      changedOrdinals: [7],
      unchangedRounds: 0,
      fullBatch: false,
      verdictCounts: { PASSED: 3 },
    };
    const part = {
      ...data,
      coverage,
      failedOrdinals: [],
      counts: { total: 3, executed: 3, passed: 3, skipped: 0, unconfirmed: 0 },
      reason: '请完整复验。',
    };
    expect(dataVerificationSchema.parse(part)).toEqual(part);
    expect(dataVerificationSchema.safeParse({ ...part, passed: true }).success).toBe(false);
    for (const patch of [
      { originalOrdinals: [1, 2, 9] },
      { changedOrdinals: [1] },
      { fullBatch: true },
      { verdictCounts: { PASSED: 4 } },
    ]) {
      expect(
        dataVerificationSchema.safeParse({ ...part, coverage: { ...coverage, ...patch } }).success,
      ).toBe(false);
    }
  });

  it('复用驱动结果仍须对齐边界项和正式项的计数', () => {
    const edge = { total: 16, executed: 16, passed: 16, unconfirmed: 0, skipped: 0 };
    const formal = { ...edge, total: 20, executed: 20, passed: 20 };
    const result = {
      status: 'PASSED',
      attempts: 0,
      passed: 36,
      total: 36,
      reason: null,
      edge,
      formal,
    };
    expect(driverVerificationSchema.parse(result)).toEqual(result);
    for (const patch of [
      { formal: undefined },
      { formal: edge },
      { edge: counts },
      { total: 16, passed: 16 },
    ]) {
      expect(driverVerificationSchema.safeParse({ ...result, ...patch }).success).toBe(false);
    }
  });
});
const configured = {
  defaultConnectionId: profile.id,
  connections: [profile],
  enabled: true,
  tasksEnabled: true,
  hasApiKey: true,
  model: 'demo',
  baseUrl: 'https://api.example.test/v1',
  version: 1,
  tools: [],
  sandboxEnabled: false,
};

describe('个人模型连接读模型', () => {
  it('丢弃未声明的字段，包括服务端意外返回的密钥', () => {
    expect(configSchema.parse({ ...configured, apiKey: crypto.randomUUID() })).toEqual(configured);
  });

  it.each([
    { tasksEnabled: false },
    { hasApiKey: false },
    { model: null },
    { baseUrl: 'http://api.example.test' },
    { version: -1 },
    { defaultConnectionId: crypto.randomUUID() },
    { connections: [profile, profile] },
    { connections: [{ ...profile, available: false }] },
    { connections: [] },
  ])('拒绝不完整或自相矛盾的启用状态 %#', (patch) => {
    expect(configSchema.safeParse({ ...configured, ...patch }).success).toBe(false);
  });
});
