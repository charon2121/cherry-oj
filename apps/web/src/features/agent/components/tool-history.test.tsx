import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { AgentAction } from '@/generated/api';

import { ToolHistory } from './tool-history';

function lookup(id: string, status: AgentAction['status']): AgentAction {
  return {
    id,
    status,
    runId: 'run',
    tool: 'catalog_statistics',
    summary: '已统计题库分布',
    attemptNo: 1,
    digest: null,
    approved: null,
    decidedAt: null,
    problemId: null,
    jobId: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

test('同一工具的多次调用可分别查看，状态变化不打断键盘查阅', async () => {
  const user = userEvent.setup();
  const inspect = vi.fn();
  const tools = [
    {
      name: 'catalog_statistics',
      label: '查看题库分布',
      group: '运营',
      description: '',
      approval: false,
    },
  ];
  const first = lookup('first', 'SUCCEEDED');
  const { rerender } = render(
    <ToolHistory actions={[lookup('next', 'RUNNING'), first]} tools={tools} inspect={inspect} />,
  );
  const toggle = screen.getByRole('button', { name: /工具调用 · 2/ });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('查看题库分布')).toBeVisible();
  await user.tab();
  await user.tab();
  await user.keyboard('{Enter}');
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await user.tab();
  expect(screen.getByRole('button', { name: '查看题库分布 · 执行中 · 记录 2' })).toHaveFocus();
  rerender(
    <ToolHistory actions={[lookup('next', 'FAILED'), first]} tools={tools} inspect={inspect} />,
  );
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: '查看题库分布 · 未完成 · 记录 2' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(inspect).toHaveBeenLastCalledWith('next');
  await user.tab();
  await user.keyboard('{Enter}');
  expect(inspect).toHaveBeenLastCalledWith('first');
});

test('有题号的查询仍折叠，自动执行的写入和目录外记录仍能直达', () => {
  const actions = [
    { ...lookup('query', 'SUCCEEDED'), tool: 'problem_check', problemId: 'example' },
    { ...lookup('write', 'SUCCEEDED'), tool: 'problem_update' },
    { ...lookup('old', 'SUCCEEDED'), tool: 'legacy' },
  ];
  const tools = [
    {
      name: 'problem_check',
      label: '检查公开条件',
      group: '题库',
      description: '',
      approval: false,
    },
    { name: 'problem_update', label: '修改私有题', group: '题库', description: '', approval: true },
  ];
  render(<ToolHistory actions={actions} tools={tools} inspect={vi.fn()} />);
  expect(screen.queryByText('检查公开条件')).not.toBeInTheDocument();
  expect(screen.getByText('修改私有题')).toBeVisible();
  expect(screen.getByText('legacy')).toBeVisible();
});
