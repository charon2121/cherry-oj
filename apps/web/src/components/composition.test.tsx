import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { EditorSplit } from '@/components/editors/editor-split';
import { FilterButtons } from '@/components/filter-buttons';
import { FormField } from '@/components/form-field';
import { SearchInput } from '@/components/search-input';
import { SelectField } from '@/components/select-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

describe('Task surfaces', () => {
  it('keeps the page action and single page name together', () => {
    render(
      <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-8 sm:py-8">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">题目</h1>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button size="lg">新建题目</Button>
          </div>
        </header>
        <div className="min-w-0">
          <h2>最近更新</h2>
        </div>
      </div>,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('button', { name: '新建题目' })).toBeEnabled();
  });
  it('keeps access instructions outside the submit form', () => {
    render(
      <div className="mx-auto flex min-h-[75dvh] w-full max-w-md flex-col justify-center px-4 py-10">
        <Card className="gap-6 py-6">
          <CardHeader className="gap-4 px-6">
            <img src="/brand-mark.svg" alt="" className="size-8" />
            <h1>修改密码</h1>
          </CardHeader>
          <CardContent className="min-w-0 px-6">
            <form aria-label="修改">
              <Button type="submit" size="lg">
                确认
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>,
    );
    const form = screen.getByRole('form');
    expect(form).not.toContainElement(screen.getByRole('heading'));
    expect(within(form).getByRole('button')).toHaveAttribute('type', 'submit');
  });
  it('keeps a recovery destination reachable', () => {
    render(
      <div className="mx-auto grid max-w-lg gap-4 px-5 pt-16">
        <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">找不到题目</h1>
        <a href="/problems">返回题库</a>
      </div>,
    );
    expect(screen.getByRole('link')).toHaveAttribute('href', '/problems');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('找不到题目');
  });
  it('keeps the coding surface named when the visual title lives in the statement', () => {
    render(
      <div className="bg-muted grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
        <h1 className="sr-only">求和</h1>
        <div className="bg-background border-b px-3 py-1.5 sm:px-4">
          <Button size="lg">显示题面</Button>
        </div>
        <div className="min-h-0 sm:p-2">代码</div>
      </div>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('求和');
    expect(screen.getByRole('button')).toHaveTextContent('显示题面');
  });
  it('keeps edits while the directory switches between a result and a message', async () => {
    const view = (empty: boolean) => (
      <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] items-start gap-6 px-4 py-6 sm:px-8 sm:py-9 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-9">
        <div className="grid min-w-0 gap-5 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:overscroll-contain lg:px-1 lg:pb-4">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">题库</h1>
          <SearchInput aria-label="题目" />
        </div>
        <div className="min-w-0">
          <Button size="lg">重置</Button>
          {(empty ? '无匹配' : null) ?? <>两数之和</>}
        </div>
      </div>
    );
    const { rerender } = render(view(false));
    await userEvent.type(screen.getByRole('searchbox'), '数组');
    rerender(view(true));
    expect(screen.queryByText('两数之和')).toBeNull();
    expect(screen.getByRole('searchbox')).toHaveValue('数组');
    expect(screen.getByRole('button', { name: '重置' })).toBeEnabled();
  });
  it('separates query controls from navigation between result batches', () => {
    render(
      <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] items-start gap-6 px-4 py-6 sm:px-8 sm:py-9 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-9">
        <div className="grid min-w-0 gap-5 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:overscroll-contain lg:px-1 lg:pb-4">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">题库</h1>
          <SearchInput aria-label="关键词" />
        </div>
        <div className="min-w-0">
          <span>按更新时间</span>
          测试
          <div className="pt-5">
            <nav aria-label="分页">
              <Button size="lg">下一批</Button>
            </nav>
          </div>
        </div>
      </div>,
    );
    expect(within(screen.getByRole('navigation')).getByRole('button')).toHaveTextContent('下一批');
    expect(screen.getByRole('searchbox', { name: '关键词' })).toBeVisible();
  });
});
describe('Filters and forms', () => {
  it.each(['全部', '正常', '停用'])('activates %s without submitting a form', async (value) => {
    const change = vi.fn(),
      submit = vi.fn();
    render(
      <form onSubmit={submit}>
        <FilterButtons
          label="状态"
          value="全部"
          onChange={change}
          options={['全部', '正常', '停用'].map((item) => ({ label: item, value: item }))}
        />
      </form>,
    );
    const group = screen.getByRole('group', { name: '状态' });
    expect(within(group).getByRole('button', { pressed: true })).toHaveTextContent('全部');
    await userEvent.click(within(group).getByRole('button', { name: value }));
    expect(change).toHaveBeenCalledWith(value);
    expect(submit).not.toHaveBeenCalled();
  });
  it('supports toggling a facet using the keyboard', async () => {
    const change = vi.fn();
    render(
      <Button
        onClick={change}
        aria-pressed
        variant="ghost"
        className="aria-pressed:bg-muted aria-pressed:font-semibold forced-colors:aria-pressed:outline"
      >
        中等
      </Button>,
    );
    await userEvent.keyboard('{Tab}{Enter}');
    expect(screen.getByRole('button', { pressed: true })).toHaveFocus();
    expect(change).toHaveBeenCalledOnce();
  });
  it('keeps descriptive tags outside the tab order', () => {
    render(<Badge variant="secondary">字符串</Badge>);
    expect(screen.getByText('字符串')).not.toHaveAttribute('tabindex');
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('composes existing hints with validation without losing the original id', () => {
    render(
      <>
        <p id="existing">大小写敏感。</p>
        <FormField label="用户名" description="最少三个字符。" error="该账号已存在。">
          <Input aria-describedby="existing" id="sample" />
        </FormField>
      </>,
    );
    const input = screen.getByRole('textbox', { name: '用户名' });
    expect(input).toHaveAttribute('id', 'sample');
    expect(input).toHaveAccessibleDescription('大小写敏感。 最少三个字符。 该账号已存在。');
  });
  it('exposes validation on compact pickers', () => {
    render(
      <SelectField
        label="模式"
        labelPlacement="hidden"
        items={[]}
        value=""
        onValueChange={vi.fn()}
        error="请选择模式。"
      />,
    );
    expect(screen.getByRole('combobox', { name: '模式' })).toHaveAccessibleDescription(
      '请选择模式。',
    );
  });
  it('moves between views with the keyboard', async () => {
    render(
      <Tabs defaultValue="a" className="min-w-0">
        <TabsList
          aria-label="编辑"
          variant="line"
          className="h-auto w-full min-w-0 flex-wrap justify-start border-b"
        >
          <TabsTrigger value="a" className="min-h-9 flex-none px-3">
            题面
          </TabsTrigger>
          <TabsTrigger value="b" className="min-h-9 flex-none px-3">
            样例
          </TabsTrigger>
        </TabsList>
        <TabsContent value="a" className="min-h-0 min-w-0 text-sm">
          正文
        </TabsContent>
        <TabsContent value="b" className="min-h-0 min-w-0 text-sm">
          示例
        </TabsContent>
      </Tabs>,
    );
    await userEvent.click(screen.getByRole('tab', { name: '题面' }));
    await userEvent.keyboard('{ArrowRight}{Enter}');
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('样例');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('示例');
  });
});
describe('Editor session', () => {
  it.each(['first', 'second', 'dock', 'stack'] as const)(
    'preserves both editor nodes when visiting %s',
    (layout) => {
      const view = (mode: typeof layout | 'split') => (
        <EditorSplit
          orientation="horizontal"
          label="列宽"
          first={<Input aria-label="左" />}
          second={<Input aria-label="右" />}
          layout={mode}
        />
      );
      const { rerender } = render(view('split'));
      const left = screen.getByLabelText('左'),
        right = screen.getByLabelText('右');
      fireEvent.change(right, { target: { value: 'draft' } });
      rerender(view(layout));
      expect(screen.queryByRole('separator')).toBeNull();
      rerender(view('split'));
      expect(screen.getByLabelText('左')).toBe(left);
      expect(screen.getByLabelText('右')).toBe(right);
      expect(right).toHaveValue('draft');
    },
  );
  it('limits vertical movement and resets the row heights', () => {
    render(
      <EditorSplit
        orientation="vertical"
        defaultRatio={0.6}
        label="行高"
        first="编辑"
        second="结果"
      />,
    );
    const separator = screen.getByRole('separator', { name: '行高' });
    fireEvent.keyDown(separator, { key: 'Home' });
    expect(separator).toHaveAttribute('aria-valuenow', '25');
    fireEvent.doubleClick(separator);
    expect(separator).toHaveAttribute('aria-valuenow', '60');
  });
});
