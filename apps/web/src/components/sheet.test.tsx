import { Button, Drawer, Link } from '@heroui/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

function TestSheet() {
  return (
    <Drawer>
      <Button>打开管理导航</Button>
      <Drawer.Backdrop>
        <Drawer.Content placement="left">
          <Drawer.Dialog aria-describedby="navigation-description">
            <Drawer.CloseTrigger aria-label="关闭管理导航" />
            <Drawer.Header>
              <Drawer.Heading>管理导航</Drawer.Heading>
              <p id="navigation-description">切换管理页面。</p>
            </Drawer.Header>
            <Drawer.Body>
              <Link href="#dashboard">Dashboard</Link>
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}

describe('Sheet', () => {
  it('closes with Escape and restores focus to its trigger', async () => {
    const user = userEvent.setup();
    render(<TestSheet />);
    const trigger = screen.getByRole('button', { name: '打开管理导航' });

    await user.click(trigger);
    expect(screen.getByRole('dialog', { name: '管理导航' })).toHaveAccessibleDescription(
      '切换管理页面。',
    );
    expect(screen.getByRole('button', { name: '关闭管理导航' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
