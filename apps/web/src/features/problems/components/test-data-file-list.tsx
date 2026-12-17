import { Button, Chip, cn, Typography } from '@heroui/react';
import { FileCode2, FileInput, FileOutput, FolderOpen } from 'lucide-react';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

import type { AnswerCases } from '@/generated/api';

import {
  type DraftTestcase,
  encodeTestDataText,
  fileExtensions,
  type TestDataSide,
  utf8Size,
} from '../lib/test-data-draft';
import { formatBytes } from './problem-workbench-dialogs';
import { TestDataCaseActions } from './test-data-case-picker';

export type FileListPosition = { offset: number } | { index: number };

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
  positionRef,
  allowGeneration,
  inputs,
  onCancelInputs,
  onGenerate,
  generationBlock,
  onOpen,
  onRename,
  onRemove,
  onImport,
}: {
  testcases: DraftTestcase[];
  filter: string;
  canEdit: boolean;
  positionRef: RefObject<FileListPosition>;
  allowGeneration: boolean;
  inputs: AnswerCases;
  onCancelInputs: () => void;
  onGenerate: () => void;
  generationBlock: string | undefined;
  onOpen: (item: DraftTestcase, side: TestDataSide) => void;
  onRename: (item: DraftTestcase) => void;
  onRemove: (item: DraftTestcase) => void;
  onImport: (files: File[]) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const pending = inputs.length > 0;
  const query = filter.toLowerCase();
  const rows = testcases
    .map((item, index) => ({ item, number: index + 1 }))
    .filter(({ item }) => item.name.toLowerCase().includes(query));

  useLayoutEffect(() => {
    const target = list.current;
    if (!target) return;
    if ('index' in positionRef.current) {
      const row = target.children.item(positionRef.current.index);
      target.scrollTop = row instanceof HTMLElement ? row.offsetTop : 0;
      positionRef.current = { offset: target.scrollTop };
    } else target.scrollTop = positionRef.current.offset;
  }, [positionRef, testcases, filter]);

  return (
    <section
      aria-label="测试文件列表"
      className={cn(
        'bg-surface text-surface-foreground relative min-w-0 overflow-hidden rounded-xl border',
        !testcases.length && !pending && canEdit && 'border-dashed',
        dragging && 'border-accent',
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
      {pending && (
        <section
          aria-label="待生成答案的输入"
          className="bg-accent-soft/50 grid gap-3 p-3 text-sm sm:p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <strong className="mr-auto font-medium" role="status">
              已选 {inputs.length} 份输入，尚无输出
            </strong>
            <div className="flex flex-wrap gap-1">
              <Button variant="ghost" isDisabled={!canEdit} onPress={onCancelInputs}>
                取消选择
              </Button>
              <Button
                isDisabled={!canEdit || !allowGeneration || !!generationBlock}
                onPress={onGenerate}
              >
                <FileCode2 aria-hidden />
                用标程生成答案
              </Button>
            </div>
          </div>
          <ul className="flex max-h-24 flex-wrap gap-x-4 gap-y-1 overflow-auto">
            {inputs.map(({ name, input }) => (
              <li key={name} className="flex min-w-0 items-center gap-1.5">
                <FileInput className="text-muted size-4 shrink-0" aria-hidden />
                <span className="truncate font-mono" title={name + '.in'}>
                  {name}.in
                </span>
                <span className="text-muted shrink-0 text-xs">{formatBytes(utf8Size(input))}</span>
              </li>
            ))}
          </ul>
          {generationBlock && (
            <Typography type="body-sm" color="muted">
              {generationBlock}
            </Typography>
          )}
        </section>
      )}
      {testcases.length > 0 && (
        <div className="bg-surface-secondary/50 text-muted flex h-10 items-center gap-2 border-b px-3 text-sm">
          <span className="w-11 shrink-0 text-center sm:w-16">测试点</span>
          <span className="sm:hidden">输入 / 输出</span>
          <span className="hidden flex-1 pl-2 sm:block">输入文件</span>
          <span className="hidden flex-1 pl-2 sm:block">输出文件</span>
          <span className="w-8" />
        </div>
      )}
      {rows.length ? (
        <ol
          ref={list}
          onScroll={(event) => {
            positionRef.current = { offset: event.currentTarget.scrollTop };
          }}
          className="relative max-h-[max(11rem,calc(100dvh-28rem))] divide-y overflow-auto sm:max-h-[max(18rem,calc(100dvh-22rem))]"
        >
          {rows.map(({ item, number }) => {
            const changed =
              item.source && (item.name !== item.source.name || item.input || item.output);
            return (
              <li
                key={item.key}
                className={cn(
                  'hover:bg-surface-secondary/25 flex min-w-0 items-center gap-2 px-3 py-1.5',
                  !item.source && 'bg-accent-soft/25',
                )}
              >
                <span className="text-muted grid w-11 shrink-0 justify-items-center text-sm tabular-nums sm:w-16">
                  {number}
                  {!item.source || changed ? (
                    <Chip variant="soft" color={item.source ? 'warning' : 'accent'} size="sm">
                      {item.source ? '已修改' : '新增'}
                    </Chip>
                  ) : null}
                </span>
                <div className="grid min-w-0 flex-1 sm:grid-cols-2 sm:gap-2">
                  {(['input', 'output'] as const).map((side) => {
                    const extension = '.' + fileExtensions[side];
                    const name = item.name + extension;
                    const Icon = side === 'input' ? FileInput : FileOutput;
                    return (
                      <Button
                        key={side}
                        variant="ghost"
                        size="md"
                        className="min-w-0 justify-start max-sm:px-2"
                        aria-label={name}
                        render={(props) => <button {...props} title={name} />}
                        onPress={() => onOpen(item, side)}
                      >
                        <Icon aria-hidden className="text-muted" />
                        <span className="flex min-w-0 font-mono">
                          <span className="truncate">{item.name}</span>
                          {extension}
                        </span>
                        <span className="text-muted ml-auto shrink-0 text-xs font-normal tabular-nums sm:text-sm">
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
        !pending && (
          <div
            role="status"
            className="text-muted grid justify-items-center gap-2 px-3 py-16 text-center text-sm"
          >
            <FolderOpen className="text-muted mb-1 size-7" aria-hidden />
            <strong className="text-foreground text-base font-medium">
              {testcases.length ? '未找到匹配的测试点' : '还没有测试点'}
            </strong>
            {canEdit &&
              !testcases.length &&
              (allowGeneration
                ? '拖入 .in 和 .out 文件，或只拖入 .in 用标程补全答案'
                : '可拖入同名的 .in 和 .out 文件')}
          </div>
        )
      )}
      {dragging && (
        <div className="bg-default/95 text-default-foreground pointer-events-none absolute inset-0 grid place-items-center text-sm">
          {allowGeneration ? '松开以识别输入或成对文件' : '松开以添加成对的 .in 和 .out 文件'}
        </div>
      )}
    </section>
  );
}
