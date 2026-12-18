import { Button, Chip, cn, Typography } from '@heroui/react';
import { CloudUpload, FileCode2, FileInput, FileOutput, FolderOpen, Pencil } from 'lucide-react';
import { type RefObject, useId, useLayoutEffect, useRef, useState } from 'react';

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
  rows,
  hasCases,
  onChooseFiles,
  onAdd,
  onClearFilter,
  canEdit,
  positionRef,
  allowGeneration,
  generateTrigger,
  hasAnswerDraft,
  inputs,
  onCancelInputs,
  onGenerate,
  generationBlock,
  onOpen,
  onRename,
  onRemove,
  onImport,
}: {
  rows: { item: DraftTestcase; number: number }[];
  hasCases: boolean;
  onChooseFiles: () => void;
  onAdd: () => void;
  onClearFilter: () => void;
  canEdit: boolean;
  positionRef: RefObject<FileListPosition>;
  allowGeneration: boolean;
  generateTrigger: RefObject<HTMLButtonElement | null>;
  hasAnswerDraft: boolean;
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
  const modifiedId = useId();
  useLayoutEffect(() => {
    const target = list.current;
    if (!target) return;
    if ('index' in positionRef.current) {
      const row = target.children.item(positionRef.current.index);
      target.scrollTop = row instanceof HTMLElement ? row.offsetTop : 0;
      positionRef.current = { offset: target.scrollTop };
    } else target.scrollTop = positionRef.current.offset;

    // 列表高度随窗口和工具栏折行变化，保持已聚焦的文件可见，不带动工作台整体滚动。
    const observer = new ResizeObserver(() => {
      const active = document.activeElement;
      if (!active || !target.contains(active)) return;
      const box = active.getBoundingClientRect();
      const viewport = target.getBoundingClientRect();
      if (box.top < viewport.top) target.scrollTop += box.top - viewport.top;
      else if (box.bottom > viewport.bottom) target.scrollTop += box.bottom - viewport.bottom;
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [positionRef, rows.length]);

  return (
    <section
      aria-label="测试文件列表"
      className={cn(
        'bg-surface text-surface-foreground relative min-w-0 overflow-hidden rounded-xl border',
        !hasCases && !pending && canEdit && 'border-dashed',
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
      <span id={modifiedId} hidden>
        已修改
      </span>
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
      {hasCases && (
        <div className="bg-surface-secondary/60 text-muted flex h-10 items-center gap-1 border-b px-2 text-sm @xl:gap-2 @xl:px-3">
          <span className="min-w-0 flex-1 @xl:hidden">测试点</span>
          <span className="hidden w-16 text-center @xl:block">序号</span>
          <span className="flex w-16 items-center justify-center gap-2 @xl:flex-1 @xl:justify-start @xl:pl-3">
            <FileInput aria-hidden className="hidden size-4 @xl:block" />
            <span>
              输入<span className="hidden @xl:inline">文件</span>
            </span>
          </span>
          <span className="flex w-16 items-center justify-center gap-2 @xl:flex-1 @xl:justify-start @xl:pl-3">
            <FileOutput aria-hidden className="hidden size-4 @xl:block" />
            <span>
              输出<span className="hidden @xl:inline">文件</span>
            </span>
          </span>
          <span className="w-8" />
        </div>
      )}
      {rows.length ? (
        <ol
          ref={list}
          onScroll={(event) => {
            positionRef.current = { offset: event.currentTarget.scrollTop };
          }}
          className="relative max-h-[max(11rem,calc(100dvh-var(--studio-top,8rem)-17rem))] divide-y overflow-auto @xl:max-h-[max(9rem,calc(100dvh-var(--studio-top,8rem)-13rem))]"
        >
          {rows.map(({ item, number }) => {
            const renamed = item.source && item.name !== item.source.name;
            const badge = !item.source ? '新增' : renamed ? '已改名' : undefined;
            return (
              <li
                key={item.key}
                className={cn(
                  'hover:bg-surface-secondary/35 flex min-w-0 items-center gap-1 px-2 py-1 @xl:gap-2 @xl:px-3',
                  !item.source && 'bg-accent-soft/25',
                )}
              >
                <span className="text-muted flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm tabular-nums @xl:w-16 @xl:flex-none @xl:justify-center">
                  <span className="text-foreground truncate font-mono @xl:hidden" title={item.name}>
                    {item.name}
                  </span>
                  {badge ? (
                    <Chip variant="soft" color={item.source ? 'warning' : 'accent'} size="sm">
                      {badge}
                    </Chip>
                  ) : (
                    <span className="hidden @xl:block">{number}</span>
                  )}
                </span>
                {(['input', 'output'] as const).map((side) => {
                  const extension = '.' + fileExtensions[side];
                  const name = item.name + extension;
                  const changed = item.source && item[side];
                  return (
                    <Button
                      key={side}
                      variant="ghost"
                      size="sm"
                      className={cn(
                        'group/file w-16 min-w-0 gap-1 @max-xl:px-0 @xl:flex-1 @xl:justify-start @xl:gap-3 @xl:px-3',
                        changed
                          ? 'bg-warning-soft text-warning-soft-foreground'
                          : 'focus:bg-default focus:text-default-foreground @max-xl:bg-surface-secondary/70',
                      )}
                      data-file={name}
                      aria-label={name}
                      {...(changed ? { 'aria-describedby': modifiedId } : {})}
                      render={(props) => <button {...props} title={name} />}
                      onPress={() => onOpen(item, side)}
                    >
                      <span className="hidden min-w-0 font-mono underline-offset-4 group-hover/file:underline group-focus-visible/file:underline @xl:flex">
                        <span className="truncate">{item.name}</span>
                        <span className="shrink-0">{extension}</span>
                      </span>
                      {changed && <Pencil aria-hidden className="size-3.5 shrink-0" />}
                      <span
                        className={cn(
                          'min-w-0 text-xs font-normal tabular-nums @xl:shrink-0',
                          changed ? '@max-xl:leading-4 @max-xl:whitespace-normal' : 'text-muted',
                        )}
                      >
                        {formatBytes(fileSize(item, side))}
                      </span>
                    </Button>
                  );
                })}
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
        (hasCases || !pending) &&
        (hasCases || !canEdit ? (
          <div className="text-muted grid justify-items-center gap-2 px-3 py-12 text-center text-sm">
            <FolderOpen className="mb-1 size-7" aria-hidden />
            <strong role="status" className="text-foreground text-base font-medium">
              {hasCases ? '未找到匹配的测试点' : '还没有测试点'}
            </strong>
            {hasCases && (
              <Button variant="secondary" size="sm" onPress={onClearFilter}>
                清除筛选
              </Button>
            )}
          </div>
        ) : (
          <div className="grid justify-items-center gap-4 px-3 py-6 text-center @xl:py-12">
            <div className="grid justify-items-center gap-1">
              <h3 className="text-base font-medium">拖入测试文件</h3>
              <Typography type="body-sm" color="muted">
                {allowGeneration
                  ? '同名 .in 和 .out，或仅用 .in 生成答案'
                  : '同名 .in 和 .out 文件'}
              </Typography>
            </div>
            <div className="grid gap-2 @xl:flex @xl:flex-wrap @xl:justify-center">
              <Button onPress={onChooseFiles}>
                <CloudUpload aria-hidden />
                选择文件
              </Button>
              <Button variant="outline" onPress={onAdd}>
                <Pencil aria-hidden />
                手写测试点
              </Button>
              {allowGeneration && !generationBlock && (
                <Button ref={generateTrigger} variant="outline" onPress={onGenerate}>
                  <FileCode2 aria-hidden />
                  {hasAnswerDraft ? '继续编辑标程' : '用标程生成答案'}
                </Button>
              )}
            </div>
          </div>
        ))
      )}
      {dragging && (
        <div className="bg-default/95 text-default-foreground pointer-events-none absolute inset-0 grid place-items-center text-sm">
          {allowGeneration ? '松开以识别输入或成对文件' : '松开以添加成对的 .in 和 .out 文件'}
        </div>
      )}
    </section>
  );
}
