import { Input, TextArea } from '@heroui/react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { FormField } from '@/components/form-field';
import { SelectField } from '@/components/select-field';

describe('FormField', () => {
  it('connects its real label and description to the control', async () => {
    const user = userEvent.setup();
    render(
      <FormField label="搜索题目" description="支持中文、题号与标签组合搜索。">
        <Input placeholder="题号、标题或标签" />
      </FormField>,
    );

    const input = screen.getByRole('textbox', { name: '搜索题目' });
    const description = screen.getByText('支持中文、题号与标签组合搜索。');
    expect(input).toHaveAccessibleDescription(description.textContent ?? '');

    await user.click(screen.getByText('搜索题目'));
    expect(input).toHaveFocus();
  });

  it('references readable error text and exposes the invalid state', () => {
    render(
      <FormField label="题目标识" error="错误：标识不能为空。" required>
        <Input defaultValue="" />
      </FormField>,
    );

    const input = screen.getByRole('textbox', { name: /题目标识/ });
    expect(input).toBeInvalid();
    expect(input).toBeRequired();
    expect(input).toHaveAccessibleDescription('错误：标识不能为空。');
  });

  it('propagates disabled state without hiding the field value', () => {
    render(
      <FormField label="判题环境" description="比赛期间由系统锁定。" disabled>
        <Input defaultValue="Linux x86_64" />
      </FormField>,
    );

    const input = screen.getByRole('textbox', { name: '判题环境' });
    expect(input).toBeDisabled();
    expect(input).toHaveValue('Linux x86_64');
  });

  it('keeps textarea semantics and user input behavior', async () => {
    const user = userEvent.setup();
    render(
      <FormField label="题目说明">
        <TextArea />
      </FormField>,
    );

    const textarea = screen.getByRole('textbox', { name: '题目说明' });
    await user.type(textarea, '这是一段完整的中文说明。');
    expect(textarea).toHaveValue('这是一段完整的中文说明。');
  });
});

describe('SelectField', () => {
  it('connects the label to the select trigger so clicking it focuses the control', async () => {
    const user = userEvent.setup();
    render(
      <SelectField
        label="编程语言"
        value=""
        onValueChange={() => {}}
        items={[
          { value: '', label: '请选择语言' },
          { value: 'cpp', label: 'C++' },
        ]}
      />,
    );

    const trigger = screen.getByRole('button', { name: /编程语言$/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(screen.getByText('编程语言'));
    expect(trigger).toHaveFocus();
  });

  it('shows the item label on the trigger, not the raw value', () => {
    render(
      <SelectField
        label="难度"
        value="EASY"
        onValueChange={() => {}}
        items={[
          { value: '', label: '全部难度' },
          { value: 'EASY', label: '简单' },
        ]}
      />,
    );

    expect(screen.getByRole('button', { name: /难度$/ })).toHaveTextContent('简单');
  });

  it('keeps focus separate from the field validation border', async () => {
    render(<SelectField label="难度" value="" onValueChange={() => {}} items={[]} />);

    const trigger = screen.getByRole('button', { name: /难度$/ });
    await userEvent.setup().tab();
    expect(trigger).toHaveFocus();
    expect(trigger).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('opens the listbox and reports the chosen value', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <SelectField
        label="难度"
        value=""
        onValueChange={onValueChange}
        items={[
          { value: '', label: '全部难度' },
          { value: 'EASY', label: '简单' },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: /难度$/ }));
    await user.click(await screen.findByRole('option', { name: '简单' }));
    expect(onValueChange).toHaveBeenCalledWith('EASY');
  });
});
