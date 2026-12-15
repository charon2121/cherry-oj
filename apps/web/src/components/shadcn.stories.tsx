import type { Meta, StoryObj } from '@storybook/tanstack-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { FormField } from './form-field';
import { SelectField } from './select-field';
import { StatusAlert } from './status-alert';

function Draft() {
  const [value, setValue] = useState('cpp');
  return (
    <div className="mx-auto grid max-w-lg gap-5 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">新建题目</h1>
        <Badge variant="secondary">私有草稿</Badge>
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
        <Textarea />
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

const meta = { title: 'shadcn/ui', component: Draft } satisfies Meta<typeof Draft>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Fields: Story = {};
export const Actions: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3 p-4">
      <Button>创建题目</Button>
      <Button variant="outline">取消</Button>
      <Button loading loadingLabel="保存中">
        保存修改
      </Button>
      <Button disabled>公开</Button>
      <Button variant="destructive">归档题目</Button>
    </div>
  ),
};
