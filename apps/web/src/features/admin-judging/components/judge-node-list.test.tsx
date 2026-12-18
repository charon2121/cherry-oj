import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { JudgeNode } from '@/generated/api';

import { JudgeNodeList } from './judge-node-list';

function node(nodeId: string, online: boolean, languages: string[]): JudgeNode {
  return { nodeId, languages, online, lastSeenAt: '2026-10-19T00:00:00Z' };
}

test('only languages without an online replica are flagged and recovery clears the warning', () => {
  const first = node('one', true, ['cpp', 'cpp', 'java']);
  const second = node('two', false, ['cpp', 'rust', 'rust']);
  const view = render(<JudgeNodeList items={[first, second]} selected="" onSelect={vi.fn()} />);
  const warning = { name: '无在线节点的语言' };
  expect(screen.getByRole('status')).toHaveTextContent('1 / 2 在线');
  const list = within(screen.getByRole('list', warning));
  expect(list.getAllByRole('listitem').map((row) => row.textContent)).toEqual(['rust']);
  const online = within(screen.getByRole('list', { name: '在线语言' }));
  expect(online.getAllByRole('listitem').map((row) => row.textContent)).toEqual(['cpp', 'java']);
  view.rerender(
    <JudgeNodeList items={[first, { ...second, online: true }]} selected="" onSelect={vi.fn()} />,
  );
  expect(screen.queryByRole('list', warning)).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('2 / 2 在线');
  expect(online.getByText('rust')).toBeVisible();
});

test('a large outage can be expanded with the keyboard and a deep link stays scoped', async () => {
  const user = userEvent.setup();
  const items = [node('offline', false, ['cpp', 'java', 'pypy', 'c', 'rust', 'swift', 'go'])];
  const view = render(<JudgeNodeList items={items} selected="" onSelect={vi.fn()} />);
  const affected = screen.getByRole('button', { name: '7 门语言无在线节点', expanded: false });
  affected.focus();
  await user.keyboard('{Enter}');
  expect(affected).toHaveAttribute('aria-expanded', 'true');
  const list = await screen.findByRole('list', { name: '无在线节点的语言' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(7);
  view.rerender(<JudgeNodeList items={items} selected="ruby" onSelect={vi.fn()} />);
  expect(screen.getByText('没有节点声明支持 ruby')).toBeVisible();
  expect(screen.queryByRole('button', { name: '7 门语言无在线节点' })).toBeNull();
});
