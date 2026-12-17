import { Button } from '@heroui/react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Settings } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

describe('Icon button', () => {
  it('requires a visible-to-assistive-technology name and activates normally', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <Button onPress={onPress} aria-label="打开设置" variant="ghost" isIconOnly size="lg">
        <Settings aria-hidden="true" />
      </Button>,
    );

    const button = screen.getByRole('button', { name: '打开设置' });
    await user.click(button);
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('does not activate when disabled', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <Button
        isDisabled
        onPress={onPress}
        aria-label="不可用的设置"
        variant="ghost"
        isIconOnly
        size="lg"
      >
        <Settings aria-hidden="true" />
      </Button>,
    );

    await user.click(screen.getByRole('button', { name: '不可用的设置' }));
    expect(onPress).not.toHaveBeenCalled();
  });
});
