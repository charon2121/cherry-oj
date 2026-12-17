import { Button, Modal } from '@heroui/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

function TestDialog() {
  return (
    <Modal>
      <Button aria-haspopup="dialog">打开删除确认</Button>
      <Modal.Backdrop>
        <Modal.Container>
          <Modal.Dialog aria-describedby="delete-description">
            <Modal.CloseTrigger aria-label="关闭对话框" />
            <Modal.Header>
              <Modal.Heading>确认删除提交？</Modal.Heading>
            </Modal.Header>
            <Modal.Body id="delete-description">
              删除后不能恢复，源代码和判题结果会从列表中移除。
            </Modal.Body>
            <Modal.Footer>
              {/* eslint-disable-next-line jsx-a11y/no-autofocus -- 用户主动打开删除确认时，默认聚焦可撤销的操作。 */}
              <Button autoFocus slot="close" variant="tertiary">
                取消
              </Button>
              <Button variant="danger">确认删除提交</Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

describe('Dialog', () => {
  it('opens from the trigger with Enter and Space', async () => {
    const user = userEvent.setup();
    render(<TestDialog />);
    const trigger = screen.getByRole('button', { name: '打开删除确认' });

    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    trigger.focus();
    await user.keyboard('{Enter}');
    const dialog = screen.getByRole('dialog', { name: '确认删除提交？' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', dialog.id);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    trigger.focus();
    await user.keyboard(' ');
    expect(screen.getByRole('dialog', { name: '确认删除提交？' })).toBeInTheDocument();
  });

  it('connects its accessible name and description', async () => {
    const user = userEvent.setup();
    render(<TestDialog />);

    await user.click(screen.getByRole('button', { name: '打开删除确认' }));
    const dialog = screen.getByRole('dialog', { name: '确认删除提交？' });

    expect(dialog).toHaveAccessibleDescription('删除后不能恢复，源代码和判题结果会从列表中移除。');
    expect(screen.getByRole('button', { name: '关闭对话框' })).toBeInTheDocument();
  });

  it('traps focus and restores it to the trigger after Escape', async () => {
    const user = userEvent.setup();
    render(<TestDialog />);
    const trigger = screen.getByRole('button', { name: '打开删除确认' });

    await user.click(trigger);
    const cancel = screen.getByRole('button', { name: '取消' });
    const close = screen.getByRole('button', { name: '关闭对话框' });
    await waitFor(() => expect(cancel).toHaveFocus());

    await user.tab({ shift: true });
    await waitFor(() => expect(close).toHaveFocus());
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: '确认删除提交' })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab();
    await waitFor(() => expect(cancel).toHaveFocus());

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
