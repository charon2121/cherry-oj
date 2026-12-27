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
  expect(screen.queryByText('查看题库分布')).not.toBeInTheDocument();
  await user.tab();
  await user.keyboard('{Enter}');
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await user.tab();
  expect(screen.getByRole('button', { name: '查看题库分布 · 执行中' })).toHaveFocus();
  rerender(
    <ToolHistory actions={[lookup('next', 'FAILED'), first]} tools={tools} inspect={inspect} />,
  );
  expect(toggle).toHaveTextContent('1 项未完成');
  expect(screen.getByRole('button', { name: '查看题库分布 · 未完成' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(inspect).toHaveBeenLastCalledWith('next');
  await user.tab();
  await user.keyboard('{Enter}');
  expect(inspect).toHaveBeenLastCalledWith('first');
});
