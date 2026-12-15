import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { RichMarkdownEditor } from '@/components/editors/rich-markdown-editor';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

import {
  maxProblemSamples,
  type SampleContent as ProblemSampleContent,
} from '../lib/statement-sections';

export type EditableProblemSample = ProblemSampleContent & { editorId: number };

export function focusSampleInput(idPrefix: string, editorId: number) {
  window.requestAnimationFrame(() => {
    const block = document.getElementById(idPrefix + '-' + editorId);
    block?.querySelector<HTMLElement>('[role="textbox"]')?.focus({ preventScroll: true });
    block?.scrollIntoView({ block: 'center' });
  });
}

export function ProblemSampleList({
  value,
  onChange,
  allocateEditorId,
  onAdd,
  idPrefix,
  disabled = false,
}: {
  value: EditableProblemSample[];
  onChange: (update: (value: EditableProblemSample[]) => EditableProblemSample[]) => void;
  allocateEditorId: () => number;
  onAdd: () => number;
  idPrefix: string;
  disabled?: boolean;
}) {
  const [newSample, setNewSample] = useState<number>();
  const update = (editorId: number, next: Partial<ProblemSampleContent>) =>
    onChange((samples) =>
      samples.map((sample) => (sample.editorId === editorId ? { ...sample, ...next } : sample)),
    );
  const move = (editorId: number, offset: -1 | 1) =>
    onChange((samples) => {
      const index = samples.findIndex((sample) => sample.editorId === editorId);
      const target = index + offset;
      const current = samples[index];
      const adjacent = samples[target];
      if (!current || !adjacent) return samples;
      const next = [...samples];
      next[index] = adjacent;
      next[target] = current;
      return next;
    });
  const duplicate = (sourceId: number) => {
    const editorId = allocateEditorId();
    onChange((samples) => {
      const index = samples.findIndex((sample) => sample.editorId === sourceId);
      const source = samples[index];
      if (!source) return samples;
      return [...samples.slice(0, index + 1), { ...source, editorId }, ...samples.slice(index + 1)];
    });
    focusSampleInput(idPrefix, editorId);
  };

  return (
    <div className="grid gap-6">
      {value.map((sample, index) => (
        <SampleBlock
          key={sample.editorId}
          id={`${idPrefix}-${sample.editorId}`}
          index={index}
          count={value.length}
          sample={sample}
          onFirstLeave={newSample === sample.editorId ? () => setNewSample(undefined) : undefined}
          disabled={disabled}
          onChange={(next) => update(sample.editorId, next)}
          onMove={(offset) => move(sample.editorId, offset)}
          onDuplicate={() => duplicate(sample.editorId)}
          onRemove={() => {
            onChange((samples) =>
              samples.filter((current) => current.editorId !== sample.editorId),
            );
            const adjacent = value[index + 1] ?? value[index - 1];
            if (adjacent) focusSampleInput(idPrefix, adjacent.editorId);
            else
              window.requestAnimationFrame(() =>
                document.getElementById(idPrefix + '-add')?.focus(),
              );
          }}
        />
      ))}
      {disabled ? null : (
        <Button
          id={`${idPrefix}-add`}
          variant="outline"
          className={
            value.length
              ? 'scroll-mt-32 justify-self-start'
              : 'text-secondary-foreground hover:border-foreground/35 h-12 scroll-mt-32 border-dashed'
          }
          disabled={value.length >= maxProblemSamples}
          data-add-sample
          onClick={() => setNewSample(onAdd())}
          size="lg"
        >
          <Plus aria-hidden="true" />
          {value.length >= maxProblemSamples ? '已达 ' + maxProblemSamples + ' 组上限' : '添加样例'}
        </Button>
      )}
    </div>
  );
}

function SampleBlock({
  id,
  index,
  count,
  sample,
  onFirstLeave,
  disabled,
  onChange,
  onMove,
  onDuplicate,
  onRemove,
}: {
  id: string;
  index: number;
  count: number;
  sample: EditableProblemSample;
  onFirstLeave: (() => void) | undefined;
  disabled: boolean;
  onChange: (next: Partial<ProblemSampleContent>) => void;
  onMove: (offset: -1 | 1) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const headingId = useId();
  const label = `样例 ${index + 1}`;
  return (
    <section
      id={id}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onFirstLeave?.();
      }}
      aria-labelledby={headingId}
      className="group/sample grid min-w-0 gap-2"
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 id={headingId} className="text-foreground text-base font-semibold tracking-tight">
          {label}
        </h3>
        {disabled ? null : (
          <div className="ml-auto flex gap-0.5 group-focus-within/sample:opacity-100! group-hover/sample:opacity-100! [@media(hover:hover)_and_(pointer:fine)]:opacity-0">
            {count > 1 && (
              <>
                <Button
                  disabled={index === 0}
                  onClick={() => onMove(-1)}
                  aria-label={`上移${label}`}
                  title={`上移${label}`}
                  variant="ghost"
                  size="icon"
                >
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                </Button>
                <Button
                  disabled={index === count - 1}
                  onClick={() => onMove(1)}
                  aria-label={`下移${label}`}
                  title={`下移${label}`}
                  variant="ghost"
                  size="icon"
                >
                  <ArrowDown className="size-3.5" aria-hidden="true" />
                </Button>
              </>
            )}
            <Button
              onClick={onDuplicate}
              disabled={count >= maxProblemSamples}
              aria-label={`将${label}复制为新样例`}
              title={`将${label}复制为新样例`}
              variant="ghost"
              size="icon"
            >
              <Copy className="size-3.5" aria-hidden="true" />
            </Button>
            {sample.input || sample.output || sample.explanationMarkdown ? (
              <Dialog>
                <DialogTrigger
                  render={
                    <Button
                      aria-label={'删除' + label}
                      title={'删除' + label}
                      variant="ghost"
                      size="icon"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  }
                />
                <DialogContent className="sm:max-w-sm">
                  <DialogHeader>
                    <DialogTitle>删除{label}？</DialogTitle>
                    <DialogDescription>这组样例的输入、输出和解释将一起删除。</DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose render={<Button variant="outline" size="lg" />}>取消</DialogClose>
                    <Button variant="destructive" onClick={onRemove} size="lg">
                      确认删除
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            ) : (
              <Button
                onClick={onRemove}
                aria-label={'删除' + label}
                title={'删除' + label}
                variant="ghost"
                size="icon"
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="grid min-w-0 gap-x-5 gap-y-3 @md:grid-cols-2">
        <CodeBlockEditor
          className="hover:border-foreground/35 has-[.cm-editor:focus-within]:border-foreground/75 has-[.cm-editor:focus-within]:ring-0"
          mode="sample"
          caption={<span className="text-[0.8125rem]">输入</span>}
          copyLabel="复制输入"
          aria-label={`${label}输入`}
          dialogTitle={`${label} · 输入`}
          value={sample.input}
          readOnly={disabled}
          onChange={(input) => onChange({ input })}
        />
        <CodeBlockEditor
          className="hover:border-foreground/35 has-[.cm-editor:focus-within]:border-foreground/75 has-[.cm-editor:focus-within]:ring-0"
          mode="sample"
          caption={<span className="text-[0.8125rem]">输出</span>}
          copyLabel="复制输出"
          aria-label={`${label}输出`}
          dialogTitle={`${label} · 输出`}
          value={sample.output}
          readOnly={disabled}
          onChange={(output) => onChange({ output })}
        />
      </div>
      {!disabled && !onFirstLeave && sample.input === '' && sample.output === '' ? (
        <p role="status" className="text-xs text-amber-800 dark:text-amber-400">
          请填写输入或输出，或删除这组样例。
        </p>
      ) : null}
      <span className="text-secondary-foreground mt-2 text-sm font-medium">
        样例解释 {disabled ? null : <span className="text-muted-foreground text-xs">选填</span>}
      </span>
      <RichMarkdownEditor
        aria-label={`${label}解释`}
        className="bg-muted/20 hover:not-focus-within:border-foreground/35 focus-within:border-foreground/75 focus-within:bg-background transition-colors focus-within:ring-0 motion-reduce:transition-none [&_.tiptap]:min-h-14 [&_.tiptap]:px-3.5 [&_.tiptap]:py-3"
        placeholder="说明如何从输入得到这个结果"
        value={sample.explanationMarkdown}
        disabled={disabled}
        onChange={(explanationMarkdown) => onChange({ explanationMarkdown })}
      />
    </section>
  );
}
