import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { agentAvatarValues } from '@/generated/states';

import { AvatarPicker } from './avatar-picker';
import { BotMark } from './bot-mark';

test('预设头像可用键盘切换，保存期间不能更换', async () => {
  const user = userEvent.setup();
  const choose = vi.fn();
  const { rerender } = render(
    <AvatarPicker
      value={{ avatar: 'BOT', photo: null }}
      initial={undefined}
      disabled={false}
      choose={choose}
    />,
  );
  expect(screen.getByRole('radiogroup', { name: '头像' })).toBeInTheDocument();
  expect(screen.getAllByRole('radio')).toHaveLength(agentAvatarValues.length);
  const selected = screen.getByRole('radio', { name: '小机器人' });
  expect(selected).toBeChecked();
  await user.tab();
  expect(screen.getByRole('button', { name: '上传头像' })).toHaveFocus();
  await user.tab();
  expect(selected).toHaveFocus();
  await user.keyboard('{ArrowRight}');
  expect(choose).toHaveBeenCalledWith({ avatar: 'CODE', photo: null });
  rerender(
    <AvatarPicker
      value={{ avatar: 'CODE', photo: null }}
      initial={undefined}
      disabled
      choose={choose}
    />,
  );
  expect(screen.getByRole('radio', { name: '程序员' })).toBeDisabled();
});

test('仅执行过程中展示动态提示，切换到待审批和空闲时清除', () => {
  const { container, rerender } = render(<BotMark avatar="CODE" working />);
  expect(container.querySelector('[data-working]')).toBeInTheDocument();
  rerender(<BotMark avatar="CODE" needsApproval />);
  expect(container.querySelector('[data-working]')).toBeNull();
  expect(container.querySelector('[data-needs-approval]')).toHaveTextContent('!');
  rerender(<BotMark avatar="CODE" />);
  expect(container.querySelector('[data-needs-approval]')).toBeNull();
});

test('沿预设列表用键盘跨行选择，最后一款可以回到第一款', async () => {
  const user = userEvent.setup();
  const choose = vi.fn();
  const picker = (avatar: (typeof agentAvatarValues)[number]) => (
    <AvatarPicker
      value={{ avatar, photo: null }}
      initial={undefined}
      disabled={false}
      choose={choose}
    />
  );
  const [first, ...others] = agentAvatarValues;
  const { rerender } = render(picker(first));
  await user.tab();
  await user.tab();
  for (const avatar of [...others, first]) {
    await user.keyboard('{ArrowRight}');
    expect(choose).toHaveBeenLastCalledWith({ avatar, photo: null });
    rerender(picker(avatar));
    const checked = screen.getByRole('radio', { checked: true });
    expect(checked).toHaveAccessibleName();
    expect(checked).toHaveFocus();
  }
});

test('同张照片只有一份临时地址，替换或关闭最后一个预览时才回收', () => {
  const create = vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:next');
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = create;
      static override revokeObjectURL = revoke;
    },
  );
  try {
    const photo = new Blob(['first']);
    const { rerender, unmount } = render(
      <>
        <BotMark avatar="CAT" preview={photo} />
        <BotMark avatar="CAT" preview={photo} />
      </>,
    );
    expect(create).toHaveBeenCalledTimes(1);
    rerender(<BotMark avatar="CAT" preview={photo} />);
    expect(revoke).not.toHaveBeenCalled();
    rerender(<BotMark avatar="CAT" preview={new Blob(['next'])} />);
    expect(revoke).toHaveBeenCalledWith('blob:first');
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:next');
  } finally {
    vi.unstubAllGlobals();
  }
});
