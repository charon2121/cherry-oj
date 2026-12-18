import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { adminLanguageKeys } from '@/features/admin-languages/api/admin-languages-api';

import { AdminProblemCreateDialog } from './admin-problem-create-dialog';

async function openCreateDialog() {
  const user = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(adminLanguageKeys.all, [{ id: 'cpp', displayName: 'C++' }]);
  const onCreate = vi.fn().mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={client}>
      <AdminProblemCreateDialog creating={false} onCreate={onCreate} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: '新建题目' }));
  const title = screen.getByRole('textbox', { name: '题目标题' });
  const slug = screen.getByRole('textbox', { name: '题目标识' });
  const language = screen.getByRole('button', { name: /初始语言$/ });
  return { user, title, slug, language, onCreate };
}

test('empty creation highlights all required fields and focuses the title', async () => {
  const { user, title, slug, onCreate } = await openCreateDialog();
  await user.click(screen.getByRole('button', { name: '创建题目' }));
  expect(await screen.findByText('请输入题目标题。')).toBeVisible();
  expect(title).toHaveFocus();
  expect(slug).toHaveAccessibleDescription('请输入题目标识。');
  expect(screen.getByText('请选择题目语言。')).toBeVisible();
  expect(onCreate).not.toHaveBeenCalled();
});

test('Enter advances to the missing identifier or language without submitting or interrupting IME', async () => {
  const { user, title, slug, language, onCreate } = await openCreateDialog();
  await user.click(title);
  await user.keyboard('{Enter}');
  expect(title).toHaveFocus();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await user.paste('两数之和');
  fireEvent.keyDown(title, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(title, { key: 'Enter', keyCode: 229 });
  expect(title).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(slug).toHaveFocus();
  expect(slug).toHaveValue('');
  await user.paste('two-');
  await user.keyboard('{Enter}');
  expect(slug).toHaveFocus();
  await user.paste('sum');
  await user.keyboard('{Enter}');
  expect(language).toHaveFocus();
  await user.clear(title);
  await user.paste('Add');
  await user.keyboard('{Enter}');
  expect(slug).toHaveValue('two-sum');
  expect(language).toHaveFocus();
  expect(onCreate).not.toHaveBeenCalled();
});

test('the starting section is retained and reset with the draft', async () => {
  const { user } = await openCreateDialog();
  const testData = () => screen.getByRole('checkbox', { name: '创建后直接准备测试数据' });
  await user.click(testData());
  await user.click(screen.getByRole('button', { name: '暂时关闭' }));
  await user.click(screen.getByRole('button', { name: '继续新建题目' }));
  expect(testData()).toBeChecked();
  await user.click(screen.getByRole('button', { name: '清空' }));
  expect(testData()).not.toBeChecked();
});

test('the slug example is a placeholder and each code mode can be selected through its explanation', async () => {
  const { user, slug } = await openCreateDialog();
  expect(slug).toHaveValue('');
  expect(slug).toHaveAttribute('placeholder', '例如 range-sum');
  const acm = screen.getByRole('radio', { name: /ACM/ });
  const core = screen.getByRole('radio', { name: /核心代码/ });
  expect(acm).toBeChecked();
  await user.click(screen.getByText('提交函数或类，需配置判题驱动'));
  expect(core).toBeChecked();
  await user.click(screen.getByText('提交完整程序，自行读写'));
  expect(acm).toBeChecked();
  expect(core).not.toBeChecked();
});

test('generating an identifier explicitly advances to the language selector', async () => {
  const { user, title, slug, language } = await openCreateDialog();
  await user.type(title, 'Two Sum');
  expect(slug).toHaveValue('');
  await user.click(screen.getByRole('button', { name: '生成标识' }));
  expect(slug).toHaveValue('two-sum');
  expect(language).toHaveFocus();
});
