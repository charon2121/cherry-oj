import { Button, Link, Popover } from '@heroui/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

function TestPopover({ nonModal = false }: { nonModal?: boolean }) {
  const [open, setOpen] = useState(false);
  const contents = (
    <>
      <Popover.Heading>本题限制</Popover.Heading>
      <p id="limits-description">
        CPU 1,000,000,000 ns，内存 268,435,456 bytes，所有单位保持明确。
      </p>
      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- 用户打开说明后可直接访问其中的第一个链接。 */}
      <Link autoFocus href="#full-limits">
        查看完整限制
      </Link>
      <Button onPress={() => setOpen(false)}>关闭说明</Button>
    </>
  );
  return (
    <>
      <Popover isOpen={open} onOpenChange={setOpen}>
        <Button aria-haspopup={nonModal ? false : 'dialog'}>查看限制说明</Button>
        <Popover.Content isNonModal={nonModal}>
          {nonModal ? (
            contents
          ) : (
            <Popover.Dialog aria-describedby="limits-description">{contents}</Popover.Dialog>
          )}
        </Popover.Content>
      </Popover>
      <Button>下一项操作</Button>
    </>
  );
}

describe('Popover', () => {
  it('opens from the trigger with Enter and Space', async () => {
    const user = userEvent.setup();
    render(<TestPopover />);
    const trigger = screen.getByRole('button', { name: '查看限制说明' });

    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    trigger.focus();
    await user.keyboard('{Enter}');
    const popover = screen.getByRole('dialog', { name: '本题限制' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', popover.id);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    trigger.focus();
    await user.keyboard(' ');
    expect(screen.getByRole('dialog', { name: '本题限制' })).toBeInTheDocument();
  });

  it('connects its accessible name and description', async () => {
    const user = userEvent.setup();
    render(<TestPopover />);

    await user.click(screen.getByRole('button', { name: '查看限制说明' }));
    const popover = screen.getByRole('dialog', { name: '本题限制' });

    expect(popover).toHaveAccessibleDescription(
      'CPU 1,000,000,000 ns，内存 268,435,456 bytes，所有单位保持明确。',
    );
  });

  it('moves focus into the disclosure and returns it on Escape', async () => {
    const user = userEvent.setup();
    render(<TestPopover />);
    const trigger = screen.getByRole('button', { name: '查看限制说明' });

    trigger.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('link', { name: '查看完整限制' })).toHaveFocus());

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('does not trap focus when used as a non-modal disclosure', async () => {
    const user = userEvent.setup();
    render(<TestPopover nonModal />);
    const trigger = screen.getByRole('button', { name: '查看限制说明' });

    trigger.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('link', { name: '查看完整限制' })).toHaveFocus());
    await user.tab();
    expect(screen.getByRole('button', { name: '关闭说明' })).toHaveFocus();
    await user.tab();
    await waitFor(() => expect(screen.getByRole('button', { name: '下一项操作' })).toHaveFocus());
  });
});
