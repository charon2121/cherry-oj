import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Settings } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';

describe('Icon button', () => {
  it('requires a visible-to-assistive-technology name and activates normally', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button
        onClick={onClick}
        aria-label="打开设置"
        title="打开设置"
        variant="ghost"
        size="icon-lg"
      >
        <Settings aria-hidden="true" />
      </Button>,
    );

    const button = screen.getByRole('button', { name: '打开设置' });
    await user.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('does not activate when disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button
        disabled
        onClick={onClick}
        aria-label="不可用的设置"
        title="不可用的设置"
        variant="ghost"
        size="icon-lg"
      >
        <Settings aria-hidden="true" />
      </Button>,
    );

    await user.click(screen.getByRole('button', { name: '不可用的设置' }));
    expect(onClick).not.toHaveBeenCalled();
  });
});
