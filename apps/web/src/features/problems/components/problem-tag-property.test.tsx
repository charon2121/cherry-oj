import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';

import { ProblemTagProperty } from './problem-tag-property';

test('commas are part of a tag and emoji count as one character each', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<ProblemTagProperty value={[]} onChange={onChange} />);
  await user.click(screen.getByRole('button', { name: '添加标签' }));
  const input = screen.getByRole('textbox', { name: '标签名' });
  await user.type(input, 'a,b，c{Enter}');
  expect(onChange).toHaveBeenCalledWith(['a,b，c']);
  await user.paste('🍒'.repeat(32));
  await user.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledWith(['🍒'.repeat(32)]);
  await user.paste('🍒'.repeat(33));
  await user.keyboard('{Enter}');
  expect(input).toHaveAccessibleDescription('每个标签不能超过 32 个字符。');
});

test('Escape discards a pending tag, while closing normally confirms it', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<ProblemTagProperty value={['数学']} onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: '添加标签' });
  await user.click(trigger);
  const input = screen.getByRole('textbox', { name: '标签名' });
  await user.type(input, '草稿');
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  await user.keyboard('{Escape}');
  expect(onChange).not.toHaveBeenCalled();
  await user.click(trigger);
  expect(screen.getByRole('textbox', { name: '标签名' })).toHaveValue('');
  await user.keyboard('排序');
  await user.click(trigger);
  expect(onChange).toHaveBeenCalledWith(['数学', '排序']);
});

function EditableTags() {
  const [value, setValue] = useState(['数学', '排序']);
  return <ProblemTagProperty value={value} onChange={setValue} />;
}

test('tags take one Tab stop and deleting a tag keeps the following action focused', async () => {
  const user = userEvent.setup();
  render(<EditableTags />);
  await user.tab();
  expect(screen.getByRole('button', { name: '删除标签 数学' })).toHaveFocus();
  await user.keyboard('{ArrowRight}{ArrowRight}');
  const trigger = screen.getByRole('button', { name: '添加标签' });
  expect(trigger).toHaveFocus();
  await user.keyboard('{ArrowLeft}{ArrowLeft}{Enter}');
  expect(screen.getByRole('button', { name: '删除标签 排序' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(trigger).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('textbox', { name: '标签名' })).toHaveFocus();
});

test('a held Backspace cannot erase the tag list and validation stays with the pending value', async () => {
  const user = userEvent.setup();
  render(<EditableTags />);
  const trigger = screen.getByRole('button', { name: '添加标签' });
  await user.click(trigger);
  const input = screen.getByRole('textbox', { name: '标签名' });
  fireEvent.keyDown(input, { key: 'Backspace', repeat: true });
  await user.type(input, '排序{Enter}');
  expect(input).toHaveAccessibleDescription('这个标签已经添加。');
  await user.click(trigger);
  await user.click(trigger);
  const restored = screen.getByRole('textbox', { name: '标签名' });
  expect(restored).toHaveValue('排序');
  expect(restored).toHaveAccessibleDescription('这个标签已经添加。');
  await user.keyboard('{ArrowLeft}');
  expect(restored).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('button', { name: '删除标签 排序' })).toBeInTheDocument();
});
