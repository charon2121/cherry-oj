import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';

import { PasswordField } from './password-field';

test('exposes a keyboard-operable password visibility control', async () => {
  const user = userEvent.setup();
  render(
    <PasswordField
      id="password"
      label="密码"
      value="Secret-Password-42!"
      onChange={() => undefined}
      autoComplete="current-password"
    />,
  );
  const input = screen.getByLabelText('密码');
  const toggle = screen.getByRole('button', { name: '显示密码' });

  expect(input).toHaveAttribute('type', 'password');
  await user.tab();
  expect(input).toHaveFocus();
  await user.tab();
  expect(toggle).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(input).toHaveAttribute('type', 'text');
  expect(screen.getByRole('button', { name: '隐藏密码' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(toggle);
  expect(input).toHaveAttribute('type', 'password');
});

test('associates the server error with its password input and removes it on recovery', () => {
  const field = (error?: string) => (
    <PasswordField
      id="current-password"
      label="当前密码"
      value=""
      onChange={() => undefined}
      autoComplete="current-password"
      error={error}
    />
  );
  const message = '当前密码验证失败，请重新输入。';
  const { rerender } = render(field(message));
  const input = screen.getByLabelText('当前密码');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveAccessibleDescription(message);
  expect(screen.getByRole('alert')).toHaveTextContent(message);

  rerender(field());
  expect(input).not.toHaveAttribute('aria-invalid', 'true');
  expect(input).not.toHaveAccessibleDescription(message);
  expect(screen.queryByRole('alert')).toBeNull();
});
