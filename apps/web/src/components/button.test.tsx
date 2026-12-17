import { Button, Spinner } from '@heroui/react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

function TestButton() {
  const [count, setCount] = useState(0);

  return (
    <Button type="button" onPress={() => setCount((value) => value + 1)} size="lg">
      已点击 {count} 次
    </Button>
  );
}

describe('Button', () => {
  it('responds to pointer and keyboard activation', async () => {
    const user = userEvent.setup();
    render(<TestButton />);

    await user.click(screen.getByRole('button', { name: '已点击 0 次' }));
    await user.keyboard('{Enter}');

    expect(screen.getByRole('button', { name: '已点击 2 次' })).toBeInTheDocument();
  });

  it('keeps the action label and blocks repeated presses while pending', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <form aria-label="提交" aria-busy="true">
        <Button type="submit" isPending aria-label="正在提交代码" onPress={onPress} size="lg">
          <Spinner aria-label="正在提交代码" color="current" size="sm" />
          提交代码
        </Button>
      </form>,
    );

    const button = screen.getByRole('button', { name: '正在提交代码' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute('aria-label', '正在提交代码');
    expect(screen.getByRole('form', { name: '提交' })).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('data-pending', 'true');
    expect(button).toHaveAttribute('type', 'button');
    expect(screen.getByRole('status', { name: '正在提交代码' })).toBeInTheDocument();
    expect(button).toHaveTextContent('提交代码');

    await user.click(button);
    expect(button).toHaveFocus();
    await user.keyboard('{Enter} ');
    expect(onPress).not.toHaveBeenCalled();
  });

  it('does not activate a disabled danger action', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <Button variant="danger" isDisabled onPress={onPress} size="lg">
        删除提交
      </Button>,
    );

    await user.click(screen.getByRole('button', { name: '删除提交' }));
    expect(onPress).not.toHaveBeenCalled();
  });

  it.each([
    'primary',
    'secondary',
    'tertiary',
    'danger',
    'danger-soft',
    'outline',
    'ghost',
  ] as const)('keeps pressed buttons disabled for %s buttons', (variant) => {
    render(
      <Button variant={variant} isDisabled aria-pressed="true" size="lg">
        已选择但不可用
      </Button>,
    );

    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAttribute('data-disabled', 'true');
  });
});
