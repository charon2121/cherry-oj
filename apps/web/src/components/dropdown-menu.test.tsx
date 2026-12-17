import { Button, Dropdown, Header, Label, Separator } from '@heroui/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

function TestDropdownMenu({ onDisabled }: { onDisabled: () => void }) {
  return (
    <Dropdown>
      <Button>打开账号菜单</Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu>
          <Dropdown.Section>
            <Header>alice</Header>
            <Dropdown.Item id="password" href="#password" textValue="修改密码">
              <Label>修改密码</Label>
            </Dropdown.Item>
            <Dropdown.Item id="disabled" isDisabled onAction={onDisabled} textValue="暂不可用">
              <Label>暂不可用</Label>
            </Dropdown.Item>
          </Dropdown.Section>
          <Separator />
          <Dropdown.Item id="logout" variant="danger" textValue="退出登录">
            <Label>退出登录</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

describe('DropdownMenu', () => {
  it('opens from the keyboard, exposes menu items, and restores focus on Escape', async () => {
    const user = userEvent.setup();
    render(<TestDropdownMenu onDisabled={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: '打开账号菜单' });

    trigger.focus();
    await user.keyboard('{Enter}');

    expect(screen.getByRole('menu', { name: '打开账号菜单' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '修改密码' })).toHaveFocus();
    expect(screen.getByRole('menuitem', { name: '暂不可用' })).toHaveAttribute('data-disabled');
    expect(screen.getByRole('menuitem', { name: '退出登录' })).toHaveClass('menu-item--danger');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('keeps disabled items readable but prevents activation', async () => {
    const user = userEvent.setup();
    const onDisabled = vi.fn();
    render(<TestDropdownMenu onDisabled={onDisabled} />);

    await user.click(screen.getByRole('button', { name: '打开账号菜单' }));
    const disabledItem = screen.getByRole('menuitem', { name: '暂不可用' });
    expect(disabledItem).toHaveAttribute('aria-disabled', 'true');
    await user.click(disabledItem);
    expect(onDisabled).not.toHaveBeenCalled();
    expect(screen.getByRole('menu', { name: '打开账号菜单' })).toBeInTheDocument();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '修改密码' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '退出登录' })).toHaveFocus();
  });
});
