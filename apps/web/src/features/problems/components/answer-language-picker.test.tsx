import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { AnswerLanguagePicker } from './answer-language-picker';

const ready = [
  { id: 'cpp', displayName: 'C++' },
  { id: 'pypy', displayName: 'Python 3' },
];
const many = [
  ...ready,
  ...Array.from({ length: 62 }, (_, index) => ({
    id: 'lang-' + index,
    displayName: '编程语言 ' + index,
  })),
];

it('少量就绪语言直接选择，外层取消切换后仍保留原语言', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<AnswerLanguagePicker languages={ready} value="cpp" onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: /作答语言$/ });
  await user.click(trigger);
  expect(screen.queryByRole('searchbox')).toBeNull();
  await user.click(await screen.findByRole('option', { name: 'Python 3' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('pypy');
  expect(trigger).toHaveTextContent('C++');
  await user.click(trigger);
  expect(await screen.findByRole('option', { selected: true })).toHaveTextContent('C++');
});

it('长列表可以按语言 ID 搜索并用键盘选择，输入法确认不会触发切换', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<AnswerLanguagePicker languages={many} value="lang-61" onChange={onChange} />);
  await user.click(screen.getByRole('button', { name: /作答语言$/ }));
  const search = await screen.findByRole('searchbox', { name: '搜索语言' });
  await waitFor(() => expect(search).toHaveFocus());
  await user.keyboard('PyPy');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  expect(screen.getByRole('option', { name: 'Python 3' })).toBeVisible();
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
  expect(onChange).not.toHaveBeenCalled();
  await user.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledExactlyOnceWith('pypy');
});

it('方向键在匹配项间移动，回车才确认切换', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<AnswerLanguagePicker languages={many} value="cpp" onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: /作答语言$/ });
  trigger.focus();
  await user.keyboard('{Enter}');
  const search = await screen.findByRole('searchbox', { name: '搜索语言' });
  await waitFor(() => expect(search).toHaveFocus());
  await user.keyboard('lang-6{ArrowDown}');
  expect(onChange).not.toHaveBeenCalled();
  await user.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledExactlyOnceWith('lang-60');
});

it('按显示名筛选、清空无匹配的查询或取消后不改变作答语言', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<AnswerLanguagePicker languages={many} value="cpp" onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: /作答语言$/ });
  await user.click(trigger);
  const search = await screen.findByRole('searchbox', { name: '搜索语言' });
  await user.type(search, '编程语言 29');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.keyboard('0');
  expect(await screen.findByText('没有匹配的语言')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '清除搜索' }));
  expect(screen.getAllByRole('option')).toHaveLength(many.length);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(onChange).not.toHaveBeenCalled();
});

it('搜索有内容时按 Escape 清空，再按一次回到当前语言', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<AnswerLanguagePicker languages={many} value="cpp" onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: /作答语言$/ });
  await user.click(trigger);
  const search = await screen.findByRole('searchbox', { name: '搜索语言' });
  await user.type(search, 'py');
  await user.keyboard('{Escape}');
  expect(search).toHaveValue('');
  expect(search).toHaveFocus();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(onChange).not.toHaveBeenCalled();
});
