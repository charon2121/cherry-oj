import { describe, expect, it } from 'vitest';

import { configSchema } from './schemas';

const profile = {
  id: crypto.randomUUID(),
  name: '模型',
  model: 'demo',
  baseUrl: 'https://api.example.test/v1',
  hasApiKey: true,
  available: true,
};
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
