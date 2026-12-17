import { Button, Dropdown, Input, Label } from '@heroui/react';
import { Files, MoreHorizontal, Pencil, Search, Trash2 } from 'lucide-react';
import { memo, type ReactNode } from 'react';

import { SelectField } from '@/components/select-field';

import type { DraftTestcase } from '../lib/test-data-draft';

type TestDataCasePickerProps = {
  testcases: DraftTestcase[];
  selectedKey: string | undefined;
  filter: string;
  canEdit: boolean;
  onFilterChange: (value: string) => void;
  onChoose: (key: string) => void;
  onRename: () => void;
  onRemove: () => void;
};

export function TestDataCaseActions({
  label,
  onRename,
  onRemove,
}: {
  label: string;
  onRename: () => void;
  onRemove: () => void;
}) {
  return (
    <Dropdown>
      <Button
        aria-label={label}
        render={(props) => <button {...props} title={label} />}
        variant="ghost"
        isIconOnly
      >
        <MoreHorizontal aria-hidden="true" />
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-44">
        <Dropdown.Menu>
          <Dropdown.Item id="rename" textValue="重命名测试点" onAction={onRename}>
            <Pencil aria-hidden="true" />
            <Label>重命名测试点</Label>
          </Dropdown.Item>
          <Dropdown.Item id="remove" textValue="移除测试点" variant="danger" onAction={onRemove}>
            <Trash2 aria-hidden="true" />
            <Label>移除测试点</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

export function TestDataCasePicker({
  testcases,
  selectedKey,
  filter,
  canEdit,
  onFilterChange,
  onChoose,
  onRename,
  onRemove,
}: TestDataCasePickerProps) {
  const query = filter.toLowerCase();
  const visibleCases = query
    ? testcases.filter((item) => item.name.toLowerCase().includes(query))
    : testcases;
  const actions = (
    <TestDataCaseActions label="测试点操作" onRename={onRename} onRemove={onRemove} />
  );
  return (
    <>
      <aside
        aria-label="测试点列表"
        className="bg-surface-secondary/30 hidden min-h-0 min-w-0 flex-col border-r @2xl:flex"
      >
        <div className="grid shrink-0 gap-2 px-3 pt-2.5 pb-2">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="text-muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            />
            <Input
              aria-label="筛选测试点"
              placeholder="筛选测试点"
              value={filter}
              className="pl-9"
              onChange={(event) => onFilterChange(event.currentTarget.value)}
            />
          </div>
        </div>
        <ul className="min-h-0 grow space-y-0.5 overflow-y-auto px-2 pb-2">
          {visibleCases.map((item) => (
            <CaseRow
              key={item.key}
              item={item}
              isSelected={item.key === selectedKey}
              onChoose={onChoose}
              actions={item.key === selectedKey && canEdit ? actions : null}
            />
          ))}
          {testcases.length > 0 && visibleCases.length === 0 ? (
            <li className="px-2 py-2">
              <p role="status" className="text-muted min-w-0 text-sm">
                未找到匹配的测试点
              </p>
            </li>
          ) : null}
        </ul>
      </aside>
      {selectedKey ? (
        <div className="bg-surface-secondary/30 flex shrink-0 items-center gap-1 border-b px-3 py-2 @2xl:hidden">
          <div className="min-w-0 grow">
            <CaseSelect
              value={selectedKey}
              items={testcases.map((item) => ({ label: item.name, value: item.key }))}
              onChoose={onChoose}
            />
          </div>
          {canEdit ? actions : null}
        </div>
      ) : null}
    </>
  );
}

// 窄屏选择器只关心名称和顺序，输入输出内容的变化无需重新生成整套菜单。
const CaseSelect = memo(
  function CaseSelect({
    value,
    items,
    onChoose,
  }: {
    value: string;
    items: { value: string; label: string }[];
    onChoose: (key: string) => void;
  }) {
    return (
      <SelectField
        label="测试点"
        labelPlacement="hidden"
        value={value}
        items={items}
        onValueChange={(next) => {
          if (next) onChoose(next);
        }}
      />
    );
  },
  (prev, next) =>
    prev.value === next.value &&
    prev.onChoose === next.onChoose &&
    prev.items.length === next.items.length &&
    prev.items.every(
      (item, i) => item.value === next.items[i]?.value && item.label === next.items[i]?.label,
    ),
);

// 文件编辑时只有当前测试点的数据引用改变，其他行不应跟着每次按键重绘。
const CaseRow = memo(function CaseRow({
  item,
  isSelected,
  onChoose,
  actions,
}: {
  item: DraftTestcase;
  isSelected: boolean;
  onChoose: (key: string) => void;
  actions: ReactNode;
}) {
  const isModified = !item.source || item.name !== item.source.name || item.input || item.output;
  return (
    <li
      data-selected={isSelected || undefined}
      className="data-selected:bg-default data-selected:text-default-foreground flex min-w-0 items-center gap-0.5 rounded-md forced-colors:data-selected:outline"
    >
      <Button
        variant="ghost"
        aria-pressed={isSelected}
        aria-label={isModified ? `${item.name}，已修改` : item.name}
        className="aria-pressed:hover:text-default-foreground min-w-0 flex-1 justify-start aria-pressed:font-semibold aria-pressed:hover:bg-transparent"
        onPress={() => onChoose(item.key)}
        size="md"
      >
        <Files
          className="text-muted group-aria-pressed/button:text-accent-soft-foreground size-4"
          aria-hidden="true"
        />
        <span className="min-w-0 truncate font-mono" title={item.name}>
          {item.name}
        </span>
        {isModified ? (
          <span className="text-warning-soft-foreground ml-auto shrink-0 text-sm font-normal">
            {item.source ? '已修改' : '新增'}
          </span>
        ) : null}
      </Button>
      {actions && <div className="mr-1 shrink-0">{actions}</div>}
    </li>
  );
});
