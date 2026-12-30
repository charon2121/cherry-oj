import { expect, test } from 'vitest';

import type { AgentWorkspace } from '@/generated/api';

import { problemStatus } from './run-state';

const workspace: AgentWorkspace = {
  version: 1,
  plan: '准备数据',
  requirements: [],
  progress: '',
  delivery: 'PUBLISHED',
  problemId: '00000000-0000-0000-0000-000000000001',
  testcaseCount: 0,
  limitsReady: false,
  targetLanguageIds: null,
  languages: [],
  ready: false,
  published: false,
  checkedAt: '2026-12-28T00:00:00Z',
};

test('只用业务核对结果显示题目状态，不以目标、样例或模型回复推断就绪', () => {
  expect(problemStatus({ ...workspace, progress: '已完成' })).toBe('尚无正式测试数据');
  const saved = { ...workspace, testcaseCount: 12 };
  expect(problemStatus(saved)).toContain('待设运行限制');
  const configured = { ...saved, limitsReady: true };
  expect(problemStatus(configured)).toContain('未通过公开检查');
  const ready = { ...configured, ready: true };
  expect(problemStatus(ready)).toContain('待公开');
  expect(problemStatus({ ...ready, published: true })).toBe('12\u00a0组测试数据 · 已公开');
  expect(problemStatus({ ...ready, published: true, checkedAt: null })).toContain('核对');
});
