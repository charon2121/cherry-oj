import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { adminLanguageKeys } from '@/features/admin-languages/api/admin-languages-api';

import { AdminProblemCreateDialog } from './admin-problem-create-dialog';

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

async function openCreateDialog(adminId?: string) {
  const user = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(adminLanguageKeys.all, [{ id: 'cpp', displayName: 'C++' }]);
  const onCreate = vi.fn().mockResolvedValue(undefined);
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <AdminProblemCreateDialog creating={false} adminId={adminId} onCreate={onCreate} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: '新建题目' }));
  const title = screen.getByRole('textbox', { name: '题目标题' });
  const slug = screen.getByRole<HTMLInputElement>('textbox', { name: '题目标识' });
  const language = screen.getByRole('button', { name: /初始语言$/ });
  return { user, title, slug, language, onCreate, unmount };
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

test('a title accepts 512 Unicode code points without truncating a paste at the UTF-16 boundary', async () => {
  const { user, title, language, onCreate } = await openCreateDialog();
  const boundary = '𠀀'.repeat(512);
  await user.click(title);
  await user.paste(boundary + '和');
  expect(title).toHaveValue(boundary + '和');
  await user.click(language);
  await user.click(screen.getByRole('option', { name: 'C++' }));
  await user.click(screen.getByRole('button', { name: '创建题目' }));
  expect(await screen.findByText('标题不能超过 512 个字符。')).toBeVisible();
  expect(title).toHaveFocus();
  expect(onCreate).not.toHaveBeenCalled();
  await user.clear(title);
  await user.paste(boundary);
  await user.click(screen.getByRole('button', { name: '创建题目' }));
  expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ title: boundary }));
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
  expect(language).toHaveFocus();
  expect(slug.value).toMatch(/^problem-[a-z0-9]{7}$/);
  await user.clear(slug);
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

test('an automatic identifier survives temporary dismissal and resets with the title', async () => {
  const { user, title, slug } = await openCreateDialog();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText('初始难度')).toBeNull();
  await user.type(title, '区间');
  const generated = slug.value;
  await user.type(title, '求和');
  expect(slug).toHaveValue(generated);
  await user.click(screen.getByRole('button', { name: '暂时关闭' }));
  await user.click(screen.getByRole('button', { name: '继续新建题目' }));
  expect(screen.getByRole('textbox', { name: '题目标识' })).toHaveValue(generated);
  await user.click(screen.getByRole('button', { name: '清空' }));
  expect(screen.getByRole('textbox', { name: '题目标识' })).toHaveValue('');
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

test('the slug follows the title until regenerated or manually edited', async () => {
  const { user, title, slug, language } = await openCreateDialog();
  await user.type(title, 'Two');
  expect(slug).toHaveValue('two');
  await user.type(title, ' Sum');
  expect(slug).toHaveValue('two-sum');
  await user.click(screen.getByRole('button', { name: '换一个标识' }));
  expect(language).toHaveFocus();
  const generated = slug.value;
  expect(generated).toMatch(/^two-sum-[a-z0-9]{7}$/);
  await user.type(title, ' Extended');
  expect(slug).toHaveValue(generated);
});

test('successful creation reuses only this account’s last available language', async () => {
  const initial = await openCreateDialog('author');
  await initial.user.type(initial.title, 'Sum');
  await initial.user.click(initial.language);
  await initial.user.click(screen.getByRole('option', { name: 'C++' }));
  await initial.user.click(screen.getByRole('button', { name: '创建题目' }));
  expect(initial.onCreate).toHaveBeenCalledWith({
    title: 'Sum',
    slug: 'sum',
    languageId: 'cpp',
    difficulty: 'UNRATED',
    codeMode: 'ACM',
  });
  initial.unmount();

  const another = await openCreateDialog('another-author');
  expect(another.language).toHaveTextContent('选择语言');
  another.unmount();
  const again = await openCreateDialog('author');
  expect(again.language).toHaveTextContent('C++');
  await again.user.type(again.title, 'Product');
  await again.user.click(screen.getByRole('button', { name: '创建题目' }));
  expect(again.onCreate).toHaveBeenCalledWith(expect.objectContaining({ languageId: 'cpp' }));
});

test('a stale initial language is never silently replaced', async () => {
  window.localStorage.setItem('cherry-oj.create-language.stale', 'retired');
  const { user, title, language, onCreate } = await openCreateDialog('stale');
  expect(language).toHaveTextContent('选择语言');
  await user.type(title, 'Sum');
  await user.click(screen.getByRole('button', { name: '创建题目' }));
  expect(await screen.findByText('请选择题目语言。')).toBeVisible();
  expect(onCreate).not.toHaveBeenCalled();
});
