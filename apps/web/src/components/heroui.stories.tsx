import { Button, Chip, Input, Spinner, TextArea, Typography } from '@heroui/react';
import type { Meta, StoryObj } from '@storybook/tanstack-react';
import { useState } from 'react';

import { FormField } from './form-field';
import { SelectField } from './select-field';
import { StatusAlert } from './status-alert';

function Draft() {
  const [value, setValue] = useState('cpp');
  return (
    <div className="mx-auto grid max-w-lg gap-5 p-4">
      <div className="flex items-center justify-between">
        <Typography type="h4" render={({ children, ...props }) => <h1 {...props}>{children}</h1>}>
          新建题目
        </Typography>
        <Chip variant="soft">私有草稿</Chip>
      </div>
      <FormField label="题目标题" required error="请输入题目标题。">
        <Input />
      </FormField>
      <SelectField
        label="初始语言"
        value={value}
        onValueChange={setValue}
        items={[
          { label: 'C++', value: 'cpp' },
          { label: 'Java', value: 'java' },
        ]}
      />
      <FormField label="题目正文" description="支持 Markdown。">
        <TextArea />
      </FormField>
      <StatusAlert title="暂时无法保存" variant="danger">
        请检查网络并重试。已填内容仍保留在这里。
      </StatusAlert>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline">取消</Button>
        <Button>重试</Button>
      </div>
    </div>
  );
}

const meta = { title: 'HeroUI/题目表单', component: Draft } satisfies Meta<typeof Draft>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Fields: Story = {};
export const Scale: Story = {
  name: '排版与按钮尺寸',
  render: () => (
    <div className="bg-surface shadow-surface mx-auto grid max-w-xl gap-4 rounded-2xl p-6">
      <Typography type="h3" render={({ children, ...props }) => <h1 {...props}>{children}</h1>}>
        两个整数的和
      </Typography>
      <Typography type="h4" render={({ children, ...props }) => <h2 {...props}>{children}</h2>}>
        题目正文
      </Typography>
      <Typography type="body-sm">给定两个整数，计算它们的和。</Typography>
      <Typography type="body-xs" color="muted">
        样例输入
      </Typography>
      <div>
        <Typography.Code>1 2</Typography.Code>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="ghost">
          复制
        </Button>
        <Button size="md" variant="secondary">
          预览题面
        </Button>
        <Button size="lg">保存修改</Button>
      </div>
    </div>
  ),
};

export const Actions: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3 p-4">
      <Button>创建题目</Button>
      <Button variant="outline">取消</Button>
      <Button isPending>
        <Spinner color="current" size="sm" aria-hidden />
        正在保存…
      </Button>
      <Button isDisabled>公开</Button>
      <Button variant="danger">归档题目</Button>
    </div>
  ),
};
