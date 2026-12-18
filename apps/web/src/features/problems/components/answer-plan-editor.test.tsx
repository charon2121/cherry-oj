import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';

import type { AdminProblem } from '@/generated/api';
import { ThemeProvider } from '@/lib/theme';

import { type AnswerDraft, newAnswerDraft } from '../lib/answer-plan';
import { AnswerPlanEditor } from './answer-plan-editor';

const problem: AdminProblem = {
  id: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772',
  slug: 'sum',
  title: '求和',
  visibility: 'PRIVATE',
  status: 'ACTIVE',
  codeMode: 'ACM',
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

function renderPlan(initial?: AnswerDraft) {
  const user = userEvent.setup();
  const onGenerate = vi.fn();
  function Editor() {
    const [draft, setDraft] = useState(initial);
    return (
      <ThemeProvider>
        <AnswerPlanEditor
          problem={problem}
          draft={draft}
          onChange={setDraft}
          onGenerate={onGenerate}
          disabled={false}
          generationBlocked={false}
          loading={false}
        />
      </ThemeProvider>
    );
  }
  render(<Editor />);
  return {
    user,
    onGenerate,
    submit: () => user.click(screen.getByRole('button', { name: '生成候选答案' })),
  };
}

test('缺少输入时定位文件入口，手填后再次生成定位缺少的标程', async () => {
  const { user, onGenerate, submit } = renderPlan();
  await submit();
  const files = within(screen.getByRole('region', { name: '输入文件拖放区' }));
  expect(files.getByRole('alert')).toHaveTextContent('请选择或填写 1 至 64 组输入');
  const choose = files.getByRole('button', { name: '选择 .in 文件' });
  expect(choose).toHaveFocus();
  expect(choose).toHaveAccessibleDescription('请选择或填写 1 至 64 组输入。');
  await user.click(files.getByRole('button', { name: '手填输入' }));
  await waitFor(() => expect(screen.getByRole('textbox', { name: '输入内容' })).toHaveFocus());
  expect(files.queryByRole('alert')).toBeNull();
  await submit();
  expect(screen.getByRole('alert')).toHaveTextContent('请填写或载入标准程序');
  expect(screen.getByRole('textbox', { name: 'C++ 生成答案的标程' })).toHaveFocus();
  expect(onGenerate).not.toHaveBeenCalled();
});

test('切到重名测试点并聚焦文件名，改名后自动展开出错的限制项', async () => {
  const base = newAnswerDraft('cpp');
  const { user, onGenerate, submit } = renderPlan({
    ...base,
    cases: [
      { name: '01', input: '1 2' },
      { name: '01', input: '3 4' },
    ],
    sources: { cpp: 'int main(){}' },
    limits: { ...base.limits, clockNs: 0 },
  });
  await submit();
  const name = screen.getByRole('textbox', { name: '文件主名' });
  expect(name).toHaveFocus();
  expect(name).toHaveAccessibleDescription(/测试点名称重复/);
  expect(screen.getByRole('textbox', { name: '输入内容' })).toHaveValue('3 4');
  await user.type(name, '-new');
  await submit();
  const clock = await screen.findByRole('spinbutton', { name: '墙钟时间（秒）' });
  await waitFor(() => expect(clock).toHaveFocus());
  expect(clock).toHaveAccessibleDescription(/须大于 0/);
  expect(onGenerate).not.toHaveBeenCalled();
});
