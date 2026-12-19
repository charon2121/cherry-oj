import {
  Button,
  Checkbox,
  Chip,
  cn,
  Pagination,
  Spinner,
  Typography,
  typographyVariants,
} from '@heroui/react';
import {
  FileCode2,
  FileInput,
  FileOutput,
  FolderOpen,
  MoveVertical,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from 'react';

import type { AnswerCases } from '@/generated/api';

import {
  type DraftTestcase,
  encodeTestDataText,
  fileExtensions,
  type TestDataSide,
  utf8Size,
  writesEmptyOutput,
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
  rows: allRows,
  page,
  pageSize,
  onPageChange,
  selection,
  chosen,
  onSelect,
  onRemoveSelection,
  onUpdateAnswers,
  updateTrigger,
  readingInputs,
  updateBlock,
  onMove,
  hasCases,
  emptyActions,
  onClearFilter,
  canEdit,
  editable,
  positionRef,
  allowGeneration,
  canReadInputs,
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
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  selection: Set<string>;
  chosen: DraftTestcase[];
  onSelect: (keys: Set<string>) => void;
  onRemoveSelection: () => void;
  onUpdateAnswers: () => void;
  updateTrigger: RefObject<HTMLButtonElement | null>;
  readingInputs: boolean;
  updateBlock: string | undefined;
  onMove: ((items: DraftTestcase[], target: number | 'choose') => void) | undefined;
  hasCases: boolean;
  emptyActions: ReactNode;
  onClearFilter: () => void;
  canEdit: boolean;
  editable: boolean;
  positionRef: RefObject<FileListPosition>;
  allowGeneration: boolean;
  canReadInputs: boolean;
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
  const pages = Math.ceil(allRows.length / pageSize);
  const rows = allRows.slice(page * pageSize, (page + 1) * pageSize);
  const firstKey = rows[0]?.item.key;
  const selectionCount = chosen.length;
  const markedCount = rows.filter(({ item }) => selection.has(item.key)).length;
  function toggle(visible: DraftTestcase[], selected: boolean) {
    const next = new Set(selection);
    for (const { key } of visible) {
      if (selected) next.add(key);
      else next.delete(key);
    }
    onSelect(next);
  }
  const modifiedId = useId();
  const emptyOutputId = useId();
  const updateReason = useId();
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
  }, [positionRef, rows.length, page, firstKey]);

  return (
    <section
      aria-label="测试文件列表"
      className={cn(
        'studio-file-list bg-surface text-surface-foreground shadow-surface relative min-w-0 overflow-clip rounded-xl',
        dragging && 'outline-accent outline-2',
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
      <span id={emptyOutputId} hidden>
        未填输出，将保存为空文件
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
        <div
          className={cn(
            'flex min-h-11 items-center gap-1 border-b px-2 py-1 text-sm @xl:gap-2 @xl:px-3',
            selectionCount
              ? 'bg-accent-soft text-accent-soft-foreground'
              : 'bg-surface-secondary/60 text-muted',
          )}
        >
          {editable && (
            <Checkbox
              aria-label={
                pages > 1
                  ? `选择第 ${page + 1} 页全部 ${rows.length} 组测试点`
                  : '选择全部可见测试点'
              }
              isSelected={!!rows.length && markedCount === rows.length}
              isIndeterminate={markedCount > 0 && markedCount < rows.length}
              isDisabled={!canEdit || !rows.length}
              className="shrink-0"
              onChange={(selected) =>
                toggle(
                  rows.map(({ item }) => item),
                  selected,
                )
              }
            >
              <Checkbox.Content className="p-1">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
              </Checkbox.Content>
            </Checkbox>
          )}
          {selectionCount > 0 ? (
            <>
              <span
                role="status"
                className="mr-auto flex min-w-0 flex-col gap-x-2 tabular-nums @sm:flex-row"
              >
                <span>已选 {selectionCount} 组</span>
                {selectionCount > markedCount && (
                  <span className="text-muted">
                    {pages > 1 ? '本页外' : '筛选外'} {selectionCount - markedCount} 组
                  </span>
                )}
              </span>
              <Button
                size="sm"
                variant="ghost"
                aria-label="取消勾选"
                className="@max-xl:min-w-8 @max-xl:px-2"
                isDisabled={!canEdit}
                onPress={() => onSelect(new Set())}
              >
                <X className="@xl:hidden" aria-hidden />
                <span className="@max-xl:hidden">取消勾选</span>
              </Button>
              {onMove && selectionCount < allRows.length && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="@max-xl:min-w-8 @max-xl:px-2"
                  aria-label="移动到…"
                  render={(props) => <button {...props} title="移动到…" />}
                  isDisabled={!canEdit}
                  onPress={() => onMove(chosen, 'choose')}
                >
                  <MoveVertical aria-hidden />
                  <span className="@max-xl:hidden">移动到…</span>
                </Button>
              )}
              <Button
                size="sm"
                variant="danger-soft"
                className="@max-xl:min-w-8 @max-xl:px-2"
                isDisabled={!canEdit}
                onPress={onRemoveSelection}
                aria-label="移除所选"
                render={(props) => <button {...props} title="移除所选" />}
              >
                <Trash2 aria-hidden />
                <span className="@max-xl:hidden">移除所选</span>
              </Button>
              {allowGeneration && (
                <Button
                  ref={updateTrigger}
                  size="sm"
                  className="@max-xl:px-2 @max-sm:min-w-8"
                  isDisabled={!canEdit || !!updateBlock}
                  isPending={readingInputs}
                  onPress={onUpdateAnswers}
                  aria-label="更新答案"
                  aria-describedby={updateReason}
                  render={(props) => (
                    <button {...props} title={updateBlock ?? '用标程更新所选测试点的输出'} />
                  )}
                >
                  {readingInputs ? (
                    <Spinner size="sm" color="current" />
                  ) : (
                    <FileCode2 className="@sm:@max-xl:hidden" aria-hidden />
                  )}
                  <span className="@max-sm:hidden">更新答案</span>
                </Button>
              )}
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 @xl:hidden">测试点</span>
              <span className="hidden w-24 pl-1 @xl:block">序号</span>
              <span className="flex w-14 items-center justify-center gap-2 @sm:w-16 @xl:flex-1 @xl:justify-start @xl:pl-3">
                <FileInput aria-hidden className="hidden size-4 @xl:block" />
                <span>
                  输入<span className="hidden @xl:inline">文件</span>
                </span>
              </span>
              <span className="flex w-14 items-center justify-center gap-2 @sm:w-16 @xl:flex-1 @xl:justify-start @xl:pl-3">
                <FileOutput aria-hidden className="hidden size-4 @xl:block" />
                <span>
                  输出<span className="hidden @xl:inline">文件</span>
                </span>
              </span>
              <span className={cn('w-8', canEdit && '@3xl:w-18')} />
            </>
          )}
        </div>
      )}
      {selectionCount > 0 && allowGeneration && (
        <p
          id={updateReason}
          role="status"
          className={
            updateBlock ? 'text-warning-soft-foreground px-3 py-1 text-sm wrap-anywhere' : 'sr-only'
          }
        >
          {updateBlock ??
            (readingInputs
              ? '正在读取所选输入…'
              : '使用标程生成候选答案，确认后只更新所选测试点的输出。')}
        </p>
      )}
      {rows.length ? (
        <ol
          ref={list}
          onScroll={(event) => {
            positionRef.current = { offset: event.currentTarget.scrollTop };
          }}
          aria-label="判题顺序"
          className="scrollbar divide-separator relative divide-y overflow-auto"
        >
          {rows.map(({ item, number }) => {
            const renamed = item.source && item.name !== item.source.name;
            const badge = !item.source ? '新增' : renamed ? '已改名' : undefined;
            return (
              <li
                key={item.key}
                className={cn(
                  'group/row hover:bg-surface-secondary/35 flex min-w-0 items-center gap-1 px-2 py-1 @xl:gap-2 @xl:px-3',
                  !item.source && 'bg-accent-soft/25',
                  selection.has(item.key) && 'bg-accent-soft/60',
                )}
              >
                {editable && (
                  <Checkbox
                    aria-label={`选择测试点 ${item.name}`}
                    isDisabled={!canEdit}
                    isSelected={selection.has(item.key)}
                    className="shrink-0"
                    onChange={(selected) => toggle([item], selected)}
                  >
                    <Checkbox.Content className="p-1">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                    </Checkbox.Content>
                  </Checkbox>
                )}
                <span className="text-muted flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm tabular-nums @xl:w-24 @xl:flex-none">
                  <span className="shrink-0 @max-xl:text-xs @xl:w-9 @xl:text-center">
                    <span className="@xl:hidden">#</span>
                    {number}
                  </span>
                  <span
                    className="text-foreground min-w-0 grow basis-8 truncate font-mono @xl:hidden"
                    title={item.name}
                  >
                    {item.name}
                  </span>
                  {badge && (
                    <Chip variant="soft" color={item.source ? 'warning' : 'accent'} size="sm">
                      {badge}
                    </Chip>
                  )}
                </span>
                {(['input', 'output'] as const).map((side) => {
                  const extension = '.' + fileExtensions[side];
                  const name = item.name + extension;
                  const changed = item.source && item[side];
                  const empty = side === 'output' && writesEmptyOutput(item);
                  return (
                    <Button
                      key={side}
                      variant="ghost"
                      size="sm"
                      className={cn(
                        'group/file w-14 min-w-0 gap-1 @max-xl:px-0 @sm:w-16 @xl:flex-1 @xl:justify-start @xl:gap-3 @xl:px-3',
                        changed
                          ? 'bg-warning-soft text-warning-soft-foreground'
                          : 'focus:bg-default focus:text-default-foreground @max-xl:bg-surface-secondary/70',
                      )}
                      data-file={name}
                      data-case-key={item.key}
                      data-case-column={side}
                      {...(canEdit ? { 'aria-keyshortcuts': 'F2' } : {})}
                      aria-label={name}
                      {...(empty || changed
                        ? { 'aria-describedby': empty ? emptyOutputId : modifiedId }
                        : {})}
                      render={(props) => <button {...props} title={name} />}
                      onPress={() => onOpen(item, side)}
                    >
                      <span className="hidden min-w-0 font-mono underline-offset-4 group-hover/file:underline group-focus-visible/file:underline @xl:flex">
                        <span className="truncate">{item.name}</span>
                        <span className="shrink-0">{extension}</span>
                      </span>
                      {changed && <Pencil aria-hidden className="size-3.5 shrink-0" />}
                      {selectionCount > 0 && (
                        <span className="font-mono text-xs @xl:hidden">{extension}</span>
                      )}
                      <span
                        className={cn(
                          'min-w-0 text-xs font-normal tabular-nums @xl:shrink-0',
                          selectionCount && '@max-xl:hidden',
                          empty
                            ? 'text-warning-soft-foreground'
                            : changed
                              ? '@max-xl:leading-4 @max-xl:whitespace-normal'
                              : 'text-muted',
                        )}
                      >
                        {empty ? '未填' : formatBytes(fileSize(item, side))}
                      </span>
                    </Button>
                  );
                })}
                {canEdit && (
                  <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label={`重命名测试点 ${item.name}`}
                    render={(props) => <button {...props} title={`重命名 ${item.name} (F2)`} />}
                    className="hidden group-focus-within/row:opacity-100 group-hover/row:opacity-100 @3xl:inline-flex pointer-fine:opacity-0"
                    onPress={() => onRename(item)}
                  >
                    <Pencil aria-hidden />
                  </Button>
                )}
                {canEdit ? (
                  <TestDataCaseActions
                    label={'测试点操作 ' + item.name}
                    order={
                      onMove && {
                        position: number,
                        count: allRows.length,
                        move: (target) => onMove([item], target),
                      }
                    }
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
        (hasCases || !editable ? (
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
          <div className="grid justify-items-center gap-5 px-3 py-9 text-center @xl:py-14">
            <div className="grid justify-items-center gap-1.5">
              <span className="bg-accent-soft text-accent-soft-foreground mb-2 grid size-12 place-items-center rounded-2xl">
                <FolderOpen className="size-6" aria-hidden />
              </span>
              <h3 className={typographyVariants({ type: 'h5' }).base()}>拖入测试文件</h3>
              <Typography type="body-sm" color="muted">
                同名的 .in 和 .out 文件可批量上传
              </Typography>
            </div>
            {emptyActions}
          </div>
        ))
      )}
      {pages > 1 && (
        <Pagination
          size="sm"
          aria-label="测试点分页"
          className="border-separator w-full flex-row gap-2 border-t px-3 py-1.5"
        >
          <Pagination.Summary aria-live="polite" className="self-center tabular-nums">
            第 {page + 1} / {pages} 页
          </Pagination.Summary>
          <Pagination.Content>
            <Pagination.Item>
              <Pagination.Previous
                aria-label="上一页"
                isDisabled={page === 0}
                onPress={() => onPageChange(page - 1)}
              >
                <Pagination.PreviousIcon />
                <span className="@max-sm:hidden">上一页</span>
              </Pagination.Previous>
            </Pagination.Item>
            <Pagination.Item>
              <Pagination.Next
                aria-label="下一页"
                isDisabled={page + 1 >= pages}
                onPress={() => onPageChange(page + 1)}
              >
                <span className="@max-sm:hidden">下一页</span>
                <Pagination.NextIcon />
              </Pagination.Next>
            </Pagination.Item>
          </Pagination.Content>
        </Pagination>
      )}
      {dragging && (
        <div className="bg-default/95 text-default-foreground pointer-events-none absolute inset-0 grid place-items-center text-sm">
          {canReadInputs ? '松开以识别输入、成对文件或 ZIP' : '松开以识别成对文件或 ZIP'}
        </div>
      )}
    </section>
  );
}
