import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { AdminIdContext } from '@/features/auth/lib/admin-id';
import { ApiError } from '@/lib/api/api-client';

import { getAdminProblem, problemKeys, updateProblem } from '../api/problems-api';
import { StatementConflictDialog } from './statement-conflict-dialog';
import {
  canKeepWorkbenchDraft,
  toFormValues,
  useProblemWorkbenchSave,
} from './use-problem-workbench-save';

vi.mock('@tanstack/react-router', () => ({ useBlocker: () => ({ status: 'idle' }) }));
vi.mock(import('../api/problems-api'), async (original) => ({
  ...(await original()),
  getAdminProblem: vi.fn(),
  updateProblem: vi.fn(),
}));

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

function openWorkbench(readFailed = false) {
  vi.mocked(updateProblem).mockReset();
  const client = new QueryClient();
  const hook = renderHook(
    (current) => useProblemWorkbenchSave(current, false, false, true, readFailed),
    {
      initialProps: problem,
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <AdminIdContext value="admin">{children}</AdminIdContext>
        </QueryClientProvider>
      ),
    },
  );
  return { ...hook, client };
}

const changed: ProblemSnapshot = {
  ...problem,
  title: '乘法',
  statementMarkdown: '计算乘积',
  samples: [{ ordinal: 1, input: '1 2', output: '2', explanationMarkdown: null }],
  allowedLanguages: problem.allowedLanguages.map((language) => ({
    ...language,
    starterCode: 'int product();',
  })),
  rowVersion: 5,
};

test('只在临时读取失败时保留草稿，非标准错误响应也不能绕过账号和资源边界', () => {
  for (const kind of ['http', 'contract'] as const) {
    for (const status of [401, 403, 404, 409]) {
      expect(canKeepWorkbenchDraft(new ApiError('', { kind, status }))).toBe(false);
    }
    for (const status of [408, 429, 502]) {
      expect(canKeepWorkbenchDraft(new ApiError('', { kind, status }))).toBe(true);
    }
  }
  expect(canKeepWorkbenchDraft(new ApiError('', { kind: 'timeout' }))).toBe(true);
  expect(
    canKeepWorkbenchDraft(new ApiError('', { kind: 'network', code: 'SESSION_CHANGED' })),
  ).toBe(false);
  expect(canKeepWorkbenchDraft(new Error('未知原因'))).toBe(false);
});

test('重读失败期间禁止手动写入题面、语言和其他依赖当前版本的内容', async () => {
  const { result } = openWorkbench(true);
  const save = vi.fn();
  act(() => {
    result.current.languageEditor.current = {
      save,
      add: vi.fn(),
      selectForRepair: vi.fn(),
      stage: vi.fn(),
    };
    result.current.setLanguagesDirty(true);
    result.current.form.setFieldValue('hintMarkdown', '    暂存\n');
  });
  await act(() => result.current.form.handleSubmit());
  expect(result.current.formValues.hintMarkdown).toBe('    暂存\n');
  expect(result.current.unsavedReason).toBe('请先重新加载题目。');
  expect(result.current.blockLanguageSave).toBe(true);
  expect(save).not.toHaveBeenCalled();
  expect(updateProblem).not.toHaveBeenCalled();
});

test('重读时没有本地修改才同步整份题面，保存使用同一版本的样例和起始代码', async () => {
  const { result, rerender } = openWorkbench();
  rerender(changed);
  expect(result.current.formValues).toEqual(toFormValues(changed));
  expect(result.current.hasUnsavedEdits).toBe(false);
  act(() => result.current.form.setFieldValue('hintMarkdown', '注意溢出'));
  vi.mocked(updateProblem).mockResolvedValueOnce({
    ...changed,
    hintMarkdown: '注意溢出',
    rowVersion: 6,
  });
  await act(() => result.current.form.handleSubmit());
  expect(updateProblem).toHaveBeenCalledWith(
    'admin',
    problem.id,
    expect.objectContaining({
      title: changed.title,
      statementMarkdown: changed.statementMarkdown,
      samples: changed.samples,
      starterCode: changed.allowedLanguages[0]?.starterCode,
      rowVersion: changed.rowVersion,
      hintMarkdown: '注意溢出',
    }),
  );
  expect(result.current.hasUnsavedEdits).toBe(false);
});

test('草稿遇到外部刷新时保留编辑基线，不能越过语言冲突或静默重新保存', async () => {
  const { result, rerender, client } = openWorkbench();
  const save = vi.fn();
  act(() => {
    result.current.languageEditor.current = {
      save,
      add: vi.fn(),
      selectForRepair: vi.fn(),
      stage: vi.fn(),
    };
    result.current.setLanguagesDirty(true);
    result.current.form.setFieldValue('hintMarkdown', '保留本地提示');
  });
  rerender(changed);
  expect(result.current.conflict).toBe(true);
  expect(result.current.formValues.hintMarkdown).toBe('保留本地提示');
  expect(result.current.languageProblem).toBe(problem);
  expect(result.current.comparison.problem).toBe(problem);
  act(() => result.current.requestSave());
  expect(save).not.toHaveBeenCalled();
  expect(updateProblem).not.toHaveBeenCalled();
  vi.mocked(getAdminProblem).mockResolvedValueOnce(changed);
  render(
    <QueryClientProvider client={client}>
      <StatementConflictDialog {...result.current.comparison} />
    </QueryClientProvider>,
  );
  await userEvent.setup().click(screen.getByRole('button', { name: '对比修改' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('语言配置也有冲突');
  expect(screen.getByRole('button', { name: '合并到题面' })).toBeDisabled();
});

test('核对期间又有新版时，旧的对比结果不能回退缓存或重放本地修改', async () => {
  const { result, rerender, client } = openWorkbench();
  act(() => result.current.form.setFieldValue('hintMarkdown', '本地提示'));
  const latest = { ...changed, title: '另一次修改', rowVersion: 6 };
  const key = problemKeys.adminProblem(problem.id);
  client.setQueryData(key, latest);
  rerender(latest);
  act(() => result.current.comparison.onApply(changed, new Set(['hintMarkdown'])));
  expect(client.getQueryData(key)).toEqual(latest);
  expect(result.current.formValues.title).toBe(problem.title);
  expect(result.current.conflict).toBe(true);
  expect(result.current.formValues.hintMarkdown).toBe('本地提示');
  vi.mocked(getAdminProblem).mockResolvedValueOnce(changed).mockResolvedValueOnce(latest);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <StatementConflictDialog {...result.current.comparison} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: '对比修改' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('题目又有更新');
  expect(screen.queryByRole('button', { name: '合并到题面' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '重新读取' }));
  expect(await screen.findByText(latest.title)).toBeVisible();
});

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
        latestKnownVersion={problem.rowVersion}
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
