import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';

function TestButton() {
  const [count, setCount] = useState(0);

  return (
    <Button type="button" onClick={() => setCount((value) => value + 1)} size="lg">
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

  it('keeps its label footprint while exposing a readable loading state', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button loading loadingLabel="正在提交代码" onClick={onClick} size="lg">
        提交代码
      </Button>,
    );

    const button = screen.getByRole('button', { name: '正在提交代码' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-label', '正在提交代码');
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('正在提交代码');
    expect(screen.getByText('提交代码')).toHaveClass('invisible');

    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('does not activate a disabled danger action', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button variant="destructive" disabled onClick={onClick} size="lg">
        删除提交
      </Button>,
    );

    await user.click(screen.getByRole('button', { name: '删除提交' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it.each(['default', 'outline', 'destructive', 'secondary', 'link', 'ghost'] as const)(
    'keeps pressed buttons disabled for %s buttons',
    (variant) => {
      render(
        <Button variant={variant} disabled aria-pressed="true" size="lg">
          已选择但不可用
        </Button>,
      );

      const button = screen.getByRole('button');
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('aria-pressed', 'true');
      expect(button).toHaveClass('disabled:opacity-50');
    },
  );
});
