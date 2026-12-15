import { Files, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react';

import { SelectField } from '@/components/select-field';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';

import { type DraftTestcase, maxTestcases } from '../lib/test-data-draft';

type TestDataCasePickerProps = {
  testcases: DraftTestcase[];
  selectedKey: string | undefined;
  filter: string;
  canEdit: boolean;
  onFilterChange: (value: string) => void;
  onChoose: (key: string) => void;
  onAdd: () => void;
  onRename: () => void;
  onRemove: () => void;
};

export function TestDataCasePicker({
  testcases,
  selectedKey,
  filter,
  canEdit,
  onFilterChange,
  onChoose,
  onAdd,
  onRename,
  onRemove,
}: TestDataCasePickerProps) {
  const visibleCases = testcases.filter((item) =>
    item.name.toLowerCase().includes(filter.toLowerCase()),
  );
  const add = (
    <Button
      disabled={!canEdit || testcases.length >= maxTestcases}
      onClick={onAdd}
      aria-label="新增测试点"
      title="新增测试点"
      variant="ghost"
      size="icon-lg"
    >
      <Plus aria-hidden="true" />
    </Button>
  );
  const actions = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            disabled={!canEdit}
            aria-label="测试点操作"
            title="测试点操作"
            variant="ghost"
            size="icon"
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-auto max-w-(--available-width) min-w-44">
        <DropdownMenuItem onClick={onRename}>
          <Pencil aria-hidden="true" />
          重命名测试点
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <Trash2 aria-hidden="true" />
          移除测试点
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <aside
        aria-label="测试点列表"
        className="border-border hidden min-h-0 min-w-0 flex-col border-r sm:flex"
      >
        <div className="grid shrink-0 gap-2 px-3 pt-2.5 pb-2">
          <div className="flex items-center gap-2 px-1">
            <span className="text-foreground min-w-0 text-sm font-semibold">测试点</span>
            <span className="text-muted-foreground min-w-0 text-xs tabular-nums">
              {testcases.length} 组
            </span>
            <div className="ml-auto">{add}</div>
          </div>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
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
          {visibleCases.map((item) => {
            const isSelected = item.key === selectedKey;
            const isModified =
              !item.source || item.name !== item.source.name || item.input || item.output;
            return (
              <li
                key={item.key}
                data-selected={isSelected || undefined}
                className="data-selected:bg-accent flex min-w-0 items-center gap-0.5 rounded-md"
              >
                <Button
                  variant="ghost"
                  aria-pressed={isSelected}
                  aria-label={isModified ? `${item.name}，已修改` : item.name}
                  className="min-h-9 min-w-0 flex-1 justify-start rounded-md px-2.5"
                  onClick={() => onChoose(item.key)}
                  size="lg"
                >
                  <Files className="size-4" aria-hidden="true" />
                  <span className="min-w-0 truncate font-mono" title={item.name}>
                    {item.name}
                  </span>
                  {isModified ? (
                    <span className="ml-auto shrink-0 text-xs text-amber-800 dark:text-amber-400">
                      已修改
                    </span>
                  ) : null}
                </Button>
                {isSelected && canEdit ? <div className="mr-1 shrink-0">{actions}</div> : null}
              </li>
            );
          })}
          {testcases.length > 0 && visibleCases.length === 0 ? (
            <li className="px-2 py-2">
              <p role="status" className="text-muted-foreground min-w-0 text-xs">
                未找到匹配的测试点
              </p>
            </li>
          ) : null}
        </ul>
      </aside>
      {selectedKey ? (
        <div className="border-border flex shrink-0 items-center gap-1 border-b px-3 py-2 sm:hidden">
          <div className="min-w-0 grow">
            <SelectField
              label="测试点"
              labelPlacement="hidden"
              value={selectedKey}
              items={testcases.map((item) => ({ label: item.name, value: item.key }))}
              onValueChange={(value) => {
                if (value) onChoose(value);
              }}
            />
          </div>
          {add}
          {canEdit ? actions : null}
        </div>
      ) : null}
    </>
  );
}
