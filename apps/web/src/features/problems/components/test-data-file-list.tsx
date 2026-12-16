import { FileText, FolderOpen } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import {
  type DraftTestcase,
  encodeTestDataText,
  fileExtensions,
  type TestDataSide,
  utf8Size,
} from '../lib/test-data-draft';
import { formatBytes } from './problem-workbench-dialogs';
import { TestDataCaseActions } from './test-data-case-picker';

function fileSize(item: DraftTestcase, side: TestDataSide) {
  const edit = item[side];
  return edit
    ? utf8Size(encodeTestDataText(edit.original, edit.text))
    : (item.source?.[side === 'input' ? 'inputBytes' : 'outputBytes'] ?? 0);
}

export function TestDataFileList({
  testcases,
  filter,
  canEdit,
  onOpen,
  onRename,
  onRemove,
  onImport,
}: {
  testcases: DraftTestcase[];
  filter: string;
  canEdit: boolean;
  onOpen: (item: DraftTestcase, side: TestDataSide) => void;
  onRename: (item: DraftTestcase) => void;
  onRemove: (item: DraftTestcase) => void;
  onImport: (files: File[]) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const query = filter.toLowerCase();
  const rows = testcases
    .map((item, index) => ({ item, number: index + 1 }))
    .filter(({ item }) => item.name.toLowerCase().includes(query));

  return (
    <section
      aria-label="测试文件列表"
      className={cn(
        'relative min-w-0 overflow-hidden rounded-xl border',
        dragging && 'border-foreground',
      )}
      onDragOver={(event) => {
        event.preventDefault();
        if (!event.dataTransfer.types.includes('Files')) return;
        event.dataTransfer.dropEffect = canEdit ? 'copy' : 'none';
        setDragging(canEdit);
      }}
      onDragLeave={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (canEdit) onImport(Array.from(event.dataTransfer.files));
      }}
    >
      <div className="bg-muted/50 text-muted-foreground flex h-10 items-center gap-2 border-b px-3 text-xs">
        <span className="w-11 shrink-0 text-center sm:w-16">测试点</span>
        <span className="sm:hidden">输入 / 输出</span>
        <span className="hidden flex-1 pl-2 sm:block">输入文件</span>
        <span className="hidden flex-1 pl-2 sm:block">输出文件</span>
        <span className="w-8" />
      </div>
      {rows.length ? (
        <ol className="max-h-[max(11rem,calc(100dvh-28rem))] divide-y overflow-auto sm:max-h-[max(18rem,calc(100dvh-22rem))]">
          {rows.map(({ item, number }) => {
            const changed =
              item.source && (item.name !== item.source.name || item.input || item.output);
            return (
              <li
                key={item.key}
                className="hover:bg-muted/25 flex min-w-0 items-center gap-2 px-3 py-1.5"
              >
                <span className="text-muted-foreground grid w-11 shrink-0 justify-items-center text-xs tabular-nums sm:w-16">
                  {number}
                  {!item.source || changed ? (
                    <span className="text-amber-800 dark:text-amber-400">
                      {item.source ? '已修改' : '新增'}
                    </span>
                  ) : null}
                </span>
                <div className="grid min-w-0 flex-1 sm:grid-cols-2 sm:gap-2">
                  {(['input', 'output'] as const).map((side) => {
                    const extension = '.' + fileExtensions[side];
                    const name = item.name + extension;
                    return (
                      <Button
                        key={side}
                        variant="ghost"
                        size="lg"
                        className="min-w-0 justify-start px-2"
                        aria-label={name}
                        title={name}
                        onClick={() => onOpen(item, side)}
                      >
                        <FileText aria-hidden className="text-muted-foreground" />
                        <span className="flex min-w-0 font-mono text-xs sm:text-sm">
                          <span className="truncate">{item.name}</span>
                          {extension}
                        </span>
                        <span className="text-muted-foreground ml-auto shrink-0 text-xs font-normal tabular-nums">
                          {formatBytes(fileSize(item, side))}
                        </span>
                      </Button>
                    );
                  })}
                </div>
                {canEdit ? (
                  <TestDataCaseActions
                    label={'测试点操作 ' + item.name}
                    onRename={() => onRename(item)}
                    onRemove={() => onRemove(item)}
                  />
                ) : (
                  <span className="w-8" />
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <div
          role="status"
          className="text-muted-foreground grid justify-items-center gap-2 px-3 py-16 text-center text-xs"
        >
          <FolderOpen className="mb-1 size-6" aria-hidden />
          <strong className="text-foreground text-sm font-medium">
            {testcases.length ? '未找到匹配的测试点' : '还没有测试点'}
          </strong>
          {canEdit && !testcases.length ? '可拖入同名的 .in 和 .out 文件' : null}
        </div>
      )}
      {dragging && (
        <div className="bg-background/90 pointer-events-none absolute inset-0 grid place-items-center text-sm">
          松开以添加成对的 .in 和 .out 文件
        </div>
      )}
    </section>
  );
}
