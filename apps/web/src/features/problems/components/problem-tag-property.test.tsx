import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { ProblemTagProperty } from './problem-tag-property';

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
