import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { getAdminProblem } from '../api/problems-api';
import { StatementConflictDialog } from './statement-conflict-dialog';
import { toFormValues } from './use-problem-workbench-save';

vi.mock('../api/problems-api', () => ({ getAdminProblem: vi.fn() }));

type ProblemSnapshot = Awaited<ReturnType<typeof getAdminProblem>>;

const problem: ProblemSnapshot = {
  id: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772',
  slug: 'sum',
  visibility: 'PRIVATE',
  status: 'ACTIVE',
  codeMode: 'ACM',
  title: '求和',
  statementMarkdown: '两数相加',
  inputDescriptionMarkdown: '两个数',
  outputDescriptionMarkdown: '和',
  constraintsMarkdown: null,
  hintMarkdown: null,
  difficulty: 'EASY',
  tags: [],
  samples: [],
  allowedLanguages: [
    { id: 'cpp', displayName: 'C++', judgeTemplate: null, solutionPrefix: null, starterCode: '' },
  ],
  testData: null,
  createdAt: '2026-10-07T00:00:00Z',
  updatedAt: '2026-10-07T00:00:00Z',
  publishedAt: null,
  rowVersion: 4,
};

async function compare(latest: ProblemSnapshot, languagesDirty = false) {
  const user = userEvent.setup();
  const onApply = vi.fn();
  const base = toFormValues(problem);
  vi.mocked(getAdminProblem).mockResolvedValueOnce(latest);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StatementConflictDialog
        base={base}
        local={{ ...base, title: '本地标题' }}
        languagesDirty={languagesDirty}
        problem={problem}
        onApply={onApply}
      />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: '对比修改' }));
  return { user, onApply };
}

test('同时修改的标题不预选，取消和读取失败都不应用新版本', async () => {
  vi.mocked(getAdminProblem).mockRejectedValueOnce(new Error('offline'));
  const { user, onApply } = await compare({ ...problem, title: '远端标题', rowVersion: 5 });
  await user.click(await screen.findByRole('button', { name: '重新读取' }));
  expect(await screen.findByText('两边都修改了，请选择')).toBeVisible();
  expect(screen.getByRole('button', { name: '同步最新版本' })).toBeDisabled();
  await user.click(screen.getByRole('radio', { name: /使用服务端/ }));
  expect(screen.getByRole('button', { name: '放弃 1 项本地修改并应用' })).toBeEnabled();
  await user.keyboard('{Escape}');
  expect(onApply).not.toHaveBeenCalled();
});

test('只保留本地修改的标题，提示采用服务端，公开题合并后仍需手动保存', async () => {
  const latest = {
    ...problem,
    hintMarkdown: '试一试',
    visibility: 'PUBLIC' as const,
    rowVersion: 5,
  };
  const { user, onApply } = await compare(latest);
  const title = await screen.findByRole('radiogroup', { name: /题目标题/ });
  const hint = screen.getByRole('radiogroup', { name: /提示/ });
  expect(within(title).getByRole('radio', { name: /保留本地/ })).toBeChecked();
  expect(within(hint).getByRole('radio', { name: /使用服务端/ })).toBeChecked();
  expect(screen.getByText(/需手动保存/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: '合并到题面' }));
  expect(onApply).toHaveBeenCalledWith(latest, new Set(['title']));
});

test('语言配置同时变更时题面合并不能绕过版本检查', async () => {
  const { onApply } = await compare(
    {
      ...problem,
      allowedLanguages: [
        {
          id: 'cpp',
          displayName: 'C++',
          judgeTemplate: null,
          solutionPrefix: null,
          starterCode: 'changed',
        },
      ],
      rowVersion: 5,
    },
    true,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('语言配置也有冲突');
  expect(screen.getByRole('button', { name: '合并到题面' })).toBeDisabled();
  expect(onApply).not.toHaveBeenCalled();
});
