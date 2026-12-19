import { Button, Dropdown, Label, ListBox, SearchField, Select, Separator } from '@heroui/react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Files,
  MoreHorizontal,
  MoveVertical,
  Pencil,
  Trash2,
} from 'lucide-react';
import { memo, type ReactNode, useLayoutEffect, useRef } from 'react';

import { OptionFilter } from '@/components/option-filter';

import type { DraftTestcase } from '../lib/test-data-draft';

type TestcaseOrder = {
  position: number;
  count: number;
  move: (target: number | 'choose') => void;
};

type TestDataCasePickerProps = {
  order?: TestcaseOrder | undefined;
  testcases: DraftTestcase[];
  selectedKey: string;
  canEdit: boolean;
  onChoose: (key: string) => void;
  onRename: () => void;
  onRemove: () => void;
};

export function TestDataCaseActions({
  label,
  onRename,
  onRemove,
  order,
}: {
  label: string;
  onRename: () => void;
  onRemove: () => void;
  order?: TestcaseOrder | undefined;
}) {
  return (
    <Dropdown>
      <Button
        aria-label={label}
        render={(props) => <button {...props} title={label} />}
        variant="ghost"
        size="sm"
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
          {order && <Separator />}
          {order && order.position > 1 && (
            <Dropdown.Item
              id="up"
              textValue="上移测试点"
              onAction={() => order.move(order.position - 1)}
            >
              <ArrowUp aria-hidden />
              <Label>上移测试点</Label>
            </Dropdown.Item>
          )}
          {order && order.position < order.count && (
            <Dropdown.Item
              id="down"
              textValue="下移测试点"
              onAction={() => order.move(order.position + 1)}
            >
              <ArrowDown aria-hidden />
              <Label>下移测试点</Label>
            </Dropdown.Item>
          )}
          {order && order.position > 2 && (
            <Dropdown.Item id="first" textValue="移到最前" onAction={() => order.move(1)}>
              <ArrowUpToLine aria-hidden />
              <Label>移到最前</Label>
            </Dropdown.Item>
          )}
          {order && order.position < order.count - 1 && (
            <Dropdown.Item id="last" textValue="移到最后" onAction={() => order.move(order.count)}>
              <ArrowDownToLine aria-hidden />
              <Label>移到最后</Label>
            </Dropdown.Item>
          )}
          {order && order.count > 2 && (
            <Dropdown.Item id="position" textValue="移动到…" onAction={() => order.move('choose')}>
              <MoveVertical aria-hidden />
              <Label>移动到…</Label>
            </Dropdown.Item>
          )}
          <Separator />
          <Dropdown.Item id="remove" textValue="移除测试点" variant="danger" onAction={onRemove}>
            <Trash2 aria-hidden="true" />
            <Label>移除测试点</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

// 文件列表与编辑区都可粘贴完整文件名，输入和输出始终按同一测试点匹配。
export function matchesTestcase(name: string, filter: string) {
  const value = name.toLowerCase();
  const query = filter.toLowerCase().trim();
  return (
    value.includes(query) ||
    (query.includes('.') && ((value + '.in').includes(query) || (value + '.out').includes(query)))
  );
}

export function hasCaseEdits(item: DraftTestcase) {
  return !item.source || item.name !== item.source.name || !!item.input || !!item.output;
}

export function TestDataCasePicker({
  testcases,
  selectedKey,
  order,
  canEdit,
  onChoose,
  onRename,
  onRemove,
}: TestDataCasePickerProps) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 @xl:hidden">
      <div className="min-w-0 grow">
        <CaseSelect
          value={selectedKey}
          items={testcases.map((item) => ({ label: item.name, value: item.key }))}
          onChoose={onChoose}
        />
      </div>
      {canEdit && (
        <TestDataCaseActions
          label="测试点操作"
          order={order}
          onRename={onRename}
          onRemove={onRemove}
        />
      )}
    </div>
  );
}

export function TestDataCaseList({
  testcases,
  selectedKey,
  order,
  filter,
  canEdit,
  onFilterChange,
  onChoose,
  onRename,
  onRemove,
}: TestDataCasePickerProps & {
  filter: string;
  onFilterChange: (value: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const container = list.current;
    const active = container?.querySelector<HTMLElement>('li[data-selected]');
    if (!container || !active) return;
    // 只滚动文件列表，避免切换文件或横竖屏时带动整个工作台。
    const showActive = () => {
      const bottom = active.offsetTop + active.offsetHeight;
      if (active.offsetTop < container.scrollTop) container.scrollTop = active.offsetTop;
      else if (bottom > container.scrollTop + container.clientHeight) {
        container.scrollTop = bottom - container.clientHeight;
      }
    };
    showActive();
    const observer = new ResizeObserver(showActive);
    observer.observe(container);
    return () => observer.disconnect();
  }, [selectedKey, filter, order?.position]);
  const visibleCases = filter
    ? testcases.filter((item) => matchesTestcase(item.name, filter))
    : testcases;
  const actions = (
    <TestDataCaseActions
      label="测试点操作"
      order={filter.trim() ? undefined : order}
      onRename={onRename}
      onRemove={onRemove}
    />
  );
  return (
    <aside
      aria-label="测试点列表"
      className="bg-surface-secondary/40 border-separator hidden min-h-0 min-w-0 flex-col border-r @xl:flex"
    >
      <SearchField
        aria-label="筛选测试点"
        variant="secondary"
        value={filter}
        onChange={onFilterChange}
        className="shrink-0 p-2"
      >
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input className="min-w-0" placeholder="搜索文件名" />
          <SearchField.ClearButton aria-label="清除筛选" />
        </SearchField.Group>
      </SearchField>
      <ul ref={list} className="relative min-h-0 grow space-y-0.5 overflow-y-auto px-2 pb-2">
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
    const list = (
      <ListBox
        className="max-h-72"
        renderEmptyState={() => (
          <p role="status" className="text-muted px-2 py-2 text-sm">
            未找到匹配的测试点
          </p>
        )}
      >
        {items.map(({ label, value: id }) => (
          <ListBox.Item key={id} id={id} textValue={label}>
            <Label className="font-mono wrap-anywhere">{label}</Label>
            <ListBox.ItemIndicator />
          </ListBox.Item>
        ))}
      </ListBox>
    );
    return (
      <Select
        aria-label="测试点"
        fullWidth
        className="min-w-0"
        value={value}
        onChange={(next) => {
          if (typeof next === 'string' && next !== value) onChoose(next);
        }}
      >
        <Select.Trigger className="w-full min-w-0">
          <Files aria-hidden className="text-muted size-4 shrink-0" />
          <Select.Value className="min-w-0 truncate font-mono" />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover className="max-w-[calc(100vw-1.5rem)]">
          {items.length > 7 ? (
            <OptionFilter label="筛选测试点" includeKeys={false} matchesName={matchesTestcase}>
              {list}
            </OptionFilter>
          ) : (
            list
          )}
        </Select.Popover>
      </Select>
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
  const isModified = hasCaseEdits(item);
  return (
    <li
      data-selected={isSelected || undefined}
      className="data-selected:bg-accent-soft data-selected:text-accent-soft-foreground flex min-w-0 items-center gap-0.5 rounded-lg forced-colors:data-selected:outline"
    >
      <Button
        variant="ghost"
        data-case-key={item.key}
        data-case-column="case"
        aria-pressed={isSelected}
        aria-label={isModified ? `${item.name}，${item.source ? '已修改' : '新增'}` : item.name}
        className="aria-pressed:text-accent-soft-foreground aria-pressed:hover:text-accent-soft-foreground min-w-0 flex-1 justify-start aria-pressed:font-semibold aria-pressed:hover:bg-transparent"
        onPress={() => onChoose(item.key)}
        size="sm"
      >
        <Files className="size-4 shrink-0" aria-hidden="true" />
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
