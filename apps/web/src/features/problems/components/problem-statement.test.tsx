import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { ProblemStatement, type StatementContent } from './problem-statement';

const statement: StatementContent = {
  title: '区间求和',
  difficulty: 'EASY',
  codeMode: 'ACM',
  tags: ['前缀和', '数组'],
  statementMarkdown: '求指定区间的元素之和。',
  inputDescriptionMarkdown: '一组整数与区间端点。',
  outputDescriptionMarkdown: '整数和。',
  constraintsMarkdown: null,
  hintMarkdown: null,
  samples: [{ ordinal: 1, input: '1 2 3\n1 3\n', output: '6', explanationMarkdown: '整个区间。' }],
};

test('the statement reveals all tags and configured languages without changing the selected case', async () => {
  const user = userEvent.setup();
  const select = vi.fn();
  const languages = [
    { id: 'cpp', displayName: 'C++' },
    { id: 'pypy', displayName: 'Python (PyPy 3)' },
  ];
  render(<ProblemStatement data={statement} languages={languages} onChooseSample={select} />);
  const properties = within(screen.getByRole('list', { name: '题目属性' }));
  expect(properties.getByText('ACM')).toBeVisible();
  expect(screen.queryByText('前缀和')).not.toBeInTheDocument();
  const tags = properties.getByRole('button', { name: '查看全部 2 个标签' });
  tags.focus();
  await user.keyboard('{Enter}');
  const tagDialog = within(await screen.findByRole('dialog', { name: '标签' }));
  expect(tagDialog.getByText('数组')).toBeVisible();
  expect(tagDialog.getByText('前缀和')).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(tags).toHaveFocus());

  await user.click(properties.getByRole('button', { name: '查看全部 2 门配置语言' }));
  const languageDialog = within(await screen.findByRole('dialog', { name: '配置语言' }));
  expect(languageDialog.getByText('C++')).toBeVisible();
  expect(languageDialog.getByText('Python (PyPy 3)')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(select).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '在测试区查看样例 1' }));
  expect(select).toHaveBeenCalledWith(1);
});

test('the preview keeps the sample and explanation without offering unavailable actions', () => {
  render(<ProblemStatement data={{ ...statement, tags: [] }} inDialog />);
  expect(screen.getByRole('heading', { name: '区间求和', level: 3 })).toBeVisible();
  expect(screen.getByRole('heading', { name: '输入说明', level: 4 })).toBeVisible();
  expect(screen.queryByRole('button', { name: /查看全部|在测试区查看/ })).not.toBeInTheDocument();
  const sample = within(screen.getByRole('region', { name: '样例 1' }));
  expect(sample.getByRole('note', { name: '样例说明' })).toHaveTextContent('整个区间。');
  expect(sample.getByRole('button', { name: '复制样例 1 输入' })).toBeVisible();
});
