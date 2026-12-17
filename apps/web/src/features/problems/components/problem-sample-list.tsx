import { Button, Toolbar, Tooltip, typographyVariants } from '@heroui/react';
import { ArrowDown, ArrowUp, Copy, Plus, Trash2, Undo2, X } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useId, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { RichMarkdownEditor } from '@/components/editors/rich-markdown-editor';

import {
  maxProblemSamples,
  type SampleContent as ProblemSampleContent,
} from '../lib/statement-sections';

export type EditableProblemSample = ProblemSampleContent & { editorId: number };

type SampleUpdate = (samples: EditableProblemSample[]) => EditableProblemSample[];
type SampleTarget = { id: number; move?: -1 | 1 } | 'add';

const sampleEditorClass =
  'bg-surface text-surface-foreground hover:border-foreground/25 has-[.cm-editor:focus-within]:border-focus has-[.cm-editor:focus-within]:ring-0';

function focusTarget(block: HTMLElement, next: SampleTarget) {
  if (next === 'add') return block;
  if (!next.move) return block.querySelector<HTMLElement>('[role="textbox"]');
  // 移到首尾后继续聚焦仍可用的方向键，用户可以按 Enter 把它移回来。
  return (
    block.querySelector<HTMLElement>(`[data-move="${next.move}"]:not(:disabled)`) ??
    block.querySelector<HTMLElement>('[data-move]:not(:disabled)')
  );
}

export function ProblemSampleList({
  value,
  onChange,
  allocateEditorId,
  idPrefix,
  disabled = false,
  blocked,
}: {
  value: EditableProblemSample[];
  onChange: (update: SampleUpdate) => void;
  allocateEditorId: () => number;
  idPrefix: string;
  disabled?: boolean;
  blocked: boolean;
}) {
  const [newSample, setNewSample] = useState<number>();
  const [removed, setRemoved] = useState<{ index: number; sample: EditableProblemSample }[]>([]);
  const latest = removed.at(-1);
  const target = useRef<SampleTarget | undefined>(undefined);
  const edit = useCallback(
    (update: SampleUpdate, focus?: SampleTarget) => {
      if (focus) target.current = focus;
      onChange(update);
    },
    [onChange],
  );

  // 等子编辑器挂载，再将焦点交给本次操作的目标。正文输入永远不重设焦点或滚动。
  useEffect(() => {
    const next = target.current;
    target.current = undefined;
    if (!next) return;
    const block = document.getElementById(idPrefix + '-' + (next === 'add' ? 'add' : next.id));
    if (!block || block.closest('[hidden]')) return;
    const focus = focusTarget(block, next);
    if (!focus) return;
    focus.focus({ preventScroll: true });
    // 正常长度的样例尽量同时露出输入、输出和解释。复制很长的样例时以编辑位置为准。
    const height = block.closest('main')?.clientHeight ?? window.innerHeight;
    const margin = Number.parseFloat(getComputedStyle(block).scrollMarginTop);
    const editor = focus.closest('[data-slot="code-block-editor"]') ?? focus;
    const context = block.offsetHeight + margin <= height ? block : editor;
    context.scrollIntoView({ block: 'nearest' });
    // 删除时只提示接续位置，不延迟删除，也不移动仍在操作中的按钮。
    block.setAttribute('data-sample-target', '');
    return () => block.removeAttribute('data-sample-target');
  }, [idPrefix, value]);

  const remove = useCallback(
    (index: number, sample: EditableProblemSample, adjacentId?: number) => {
      setRemoved((previous) => [...previous.slice(1 - maxProblemSamples), { index, sample }]);
      edit(
        (samples) => samples.filter((current) => current.editorId !== sample.editorId),
        adjacentId === undefined ? 'add' : { id: adjacentId },
      );
    },
    [edit],
  );
  const undo = () => {
    if (!latest || value.length >= maxProblemSamples) return;
    setRemoved((previous) => previous.slice(0, -1));
    edit(
      (samples) => [
        ...samples.slice(0, latest.index),
        latest.sample,
        ...samples.slice(latest.index),
      ],
      { id: latest.sample.editorId },
    );
  };
  const undoRow = latest && !disabled && (
    <div className="bg-surface-secondary rounded-field flex min-w-0 flex-wrap items-center gap-2 px-3 py-2 text-sm">
      <span role="status" className="mr-auto">
        已删除样例 {latest.index + 1}
      </span>
      <Button
        variant="secondary"
        size="sm"
        isDisabled={value.length >= maxProblemSamples}
        onPress={undo}
      >
        <Undo2 aria-hidden />
        撤销删除
      </Button>
      <Button
        variant="ghost"
        size="sm"
        isIconOnly
        aria-label="关闭撤销提示"
        onPress={() => setRemoved([])}
      >
        <X aria-hidden />
      </Button>
    </div>
  );

  const add = () => {
    const editorId = allocateEditorId();
    setNewSample(editorId);
    edit((samples) => [...samples, { editorId, input: '', output: '', explanationMarkdown: '' }], {
      id: editorId,
    });
  };
  return (
    <div className="grid gap-6">
      {value.map((sample, index) => (
        <Fragment key={sample.editorId}>
          {latest?.index === index && undoRow}
          <SampleBlock
            onRemove={remove}
            id={idPrefix + '-' + sample.editorId}
            index={index}
            last={index === value.length - 1}
            full={value.length >= maxProblemSamples}
            adjacentId={(value[index + 1] ?? value[index - 1])?.editorId}
            sample={sample}
            onFirstLeave={newSample === sample.editorId ? () => setNewSample(undefined) : undefined}
            disabled={disabled}
            blocked={blocked && !sample.input && !sample.output}
            onChange={edit}
            allocateEditorId={allocateEditorId}
          />
        </Fragment>
      ))}
      {latest && latest.index >= value.length && undoRow}
      {disabled ? null : (
        <Button
          id={idPrefix + '-add'}
          variant="outline"
          className={
            value.length
              ? 'scroll-mt-32 justify-self-start'
              : 'text-default-foreground hover:border-foreground/25 scroll-mt-32 border-dashed'
          }
          isDisabled={value.length >= maxProblemSamples}
          data-add-sample
          onPress={add}
          size="lg"
        >
          <Plus aria-hidden="true" />
          {value.length >= maxProblemSamples ? '已达 ' + maxProblemSamples + ' 组上限' : '添加样例'}
        </Button>
      )}
    </div>
  );
}

// 一组样例包含三个编辑器。只更新当前一组，位置和相邻对象不变的组保持原样。
const SampleBlock = memo(function SampleBlock({
  id,
  index,
  last,
  full,
  adjacentId,
  sample,
  onFirstLeave,
  onRemove,
  disabled,
  blocked,
  onChange,
  allocateEditorId,
}: {
  id: string;
  index: number;
  last: boolean;
  full: boolean;
  adjacentId: number | undefined;
  sample: EditableProblemSample;
  onRemove: (index: number, sample: EditableProblemSample, adjacentId?: number) => void;
  onFirstLeave: (() => void) | undefined;
  disabled: boolean;
  blocked: boolean;
  onChange: (update: SampleUpdate, target?: SampleTarget) => void;
  allocateEditorId: () => number;
}) {
  const headingId = useId();
  const label = `样例 ${index + 1}`;
  const empty = !sample.input && !sample.output;
  const message =
    !empty || disabled
      ? undefined
      : !onFirstLeave
        ? '请填写输入或输出，或删除这组样例。'
        : blocked
          ? label + ' 的输入和输出均为空'
          : undefined;
  const update = (next: Partial<ProblemSampleContent>) =>
    onChange((samples) =>
      samples.map((current) =>
        current.editorId === sample.editorId ? { ...current, ...next } : current,
      ),
    );
  const move = (offset: -1 | 1) =>
    onChange(
      (samples) => {
        const current = samples[index];
        const adjacent = samples[index + offset];
        if (!current || !adjacent) return samples;
        const next = [...samples];
        next[index] = adjacent;
        next[index + offset] = current;
        return next;
      },
      { id: sample.editorId, move: offset },
    );
  const duplicate = () => {
    const editorId = allocateEditorId();
    onChange(
      (samples) => {
        const current = samples[index];
        if (!current) return samples;
        return [
          ...samples.slice(0, index + 1),
          { ...current, editorId },
          ...samples.slice(index + 1),
        ];
      },
      { id: editorId },
    );
  };
  return (
    <section
      id={id}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onFirstLeave?.();
      }}
      aria-labelledby={headingId}
      aria-describedby={message ? id + '-message' : undefined}
      className="group/sample grid min-w-0 gap-2"
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3
          id={headingId}
          className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}
        >
          {label}
        </h3>
        {disabled ? null : (
          <Toolbar
            aria-label={label + '操作'}
            className="ml-auto flex gap-0.5 transition-opacity duration-100 group-focus-within/sample:opacity-100! group-hover/sample:opacity-100! [@media(hover:hover)_and_(pointer:fine)_and_(forced-colors:none)]:opacity-0"
          >
            {adjacentId !== undefined && (
              <>
                <Tooltip delay={350}>
                  <Button
                    data-move="-1"
                    isDisabled={index === 0}
                    onPress={() => move(-1)}
                    aria-label={`上移${label}`}
                    size="sm"
                    variant="ghost"
                    isIconOnly
                  >
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Tooltip.Content>{`上移${label}`}</Tooltip.Content>
                </Tooltip>
                <Tooltip delay={350}>
                  <Button
                    data-move="1"
                    isDisabled={last}
                    onPress={() => move(1)}
                    aria-label={`下移${label}`}
                    size="sm"
                    variant="ghost"
                    isIconOnly
                  >
                    <ArrowDown aria-hidden="true" />
                  </Button>
                  <Tooltip.Content>{`下移${label}`}</Tooltip.Content>
                </Tooltip>
              </>
            )}
            <Tooltip delay={350}>
              <Button
                onPress={duplicate}
                isDisabled={full}
                aria-label={`将${label}复制为新样例`}
                size="sm"
                variant="ghost"
                isIconOnly
              >
                <Copy aria-hidden="true" />
              </Button>
              <Tooltip.Content>{`将${label}复制为新样例`}</Tooltip.Content>
            </Tooltip>
            <Tooltip delay={350}>
              <Button
                onPress={() => onRemove(index, sample, adjacentId)}
                aria-label={'删除' + label}
                size="sm"
                variant="ghost"
                isIconOnly
              >
                <Trash2 aria-hidden />
              </Button>
              <Tooltip.Content>删除{label}</Tooltip.Content>
            </Tooltip>
          </Toolbar>
        )}
      </div>
      <div className="grid min-w-0 gap-x-5 gap-y-3 @md:grid-cols-2">
        <CodeBlockEditor
          className={sampleEditorClass}
          mode="sample"
          caption={<span className="text-sm">输入</span>}
          copyLabel="复制输入"
          aria-label={`${label}输入`}
          dialogTitle={`${label} · 输入`}
          value={sample.input}
          readOnly={disabled}
          onChange={(input) => update({ input })}
        />
        <CodeBlockEditor
          className={sampleEditorClass}
          mode="sample"
          caption={<span className="text-sm">输出</span>}
          copyLabel="复制输出"
          aria-label={`${label}输出`}
          dialogTitle={`${label} · 输出`}
          value={sample.output}
          readOnly={disabled}
          onChange={(output) => update({ output })}
        />
      </div>
      <div className="mt-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <span className="text-sm font-medium">样例解释</span>
        {message && (
          <p
            id={id + '-message'}
            role={blocked ? 'alert' : 'status'}
            className="text-warning-soft-foreground text-xs @sm:text-sm"
          >
            {message}
          </p>
        )}
      </div>
      <RichMarkdownEditor
        aria-label={`${label}解释`}
        className="bg-surface dark:bg-surface text-surface-foreground hover:not-focus-within:border-foreground/25 focus-within:border-focus transition-colors duration-[120ms] focus-within:ring-0 motion-reduce:transition-none [&_.tiptap]:min-h-14 [&_.tiptap]:px-3.5 [&_.tiptap]:py-3"
        value={sample.explanationMarkdown}
        disabled={disabled}
        onChange={(explanationMarkdown) => update({ explanationMarkdown })}
      />
    </section>
  );
});
