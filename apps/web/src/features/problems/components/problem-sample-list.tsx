import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from 'lucide-react';
import { useId } from 'react';

import { Button } from '@/components/ui/button';
import { CodeBlockEditor } from '@/components/ui/code-block-editor';
import { IconButton } from '@/components/ui/icon-button';
import { RichMarkdownEditor } from '@/components/ui/rich-markdown-editor';

type ProblemSampleContent = {
  input: string;
  output: string;
  explanationMarkdown: string;
  intentionallyEmpty: boolean;
};

export type EditableProblemSample = ProblemSampleContent & { editorId: number };

const emptySample: ProblemSampleContent = {
  input: '',
  output: '',
  explanationMarkdown: '',
  intentionallyEmpty: false,
};

// 输入输出直接在代码块内录入；全空的样例可以在本组明确确认留空。

export function ProblemSampleList({
  value,
  onChange,
  allocateEditorId,
  idPrefix,
  disabled = false,
}: {
  value: EditableProblemSample[];
  onChange: (update: (value: EditableProblemSample[]) => EditableProblemSample[]) => void;
  allocateEditorId: () => number;
  idPrefix: string;
  disabled?: boolean;
}) {
  const update = (editorId: number, next: Partial<ProblemSampleContent>) =>
    onChange((samples) =>
      samples.map((sample) => {
        if (sample.editorId !== editorId) return sample;
        const updated = { ...sample, ...next };
        if (updated.input !== sample.input || updated.output !== sample.output) {
          updated.intentionallyEmpty = false;
        }
        return updated;
      }),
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
      return [
        ...samples.slice(0, index + 1),
        { ...source, editorId, intentionallyEmpty: false },
        ...samples.slice(index + 1),
      ];
    });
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
          disabled={disabled}
          onChange={(next) => update(sample.editorId, next)}
          onMove={(offset) => move(sample.editorId, offset)}
          onDuplicate={() => duplicate(sample.editorId)}
          onRemove={() =>
            onChange((samples) => samples.filter((current) => current.editorId !== sample.editorId))
          }
        />
      ))}
      {disabled ? null : (
        <Button
          id={`${idPrefix}-add`}
          variant="ghost"
          size="sm"
          className="text-fg-meta scroll-mt-20 justify-self-start md:scroll-mt-6 lg:scroll-mt-20"
          onClick={() => {
            const sample = { ...emptySample, editorId: allocateEditorId() };
            onChange((samples) => [...samples, sample]);
          }}
        >
          <Plus aria-hidden="true" />
          添加样例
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
      aria-labelledby={headingId}
      className="group/sample grid min-w-0 scroll-mt-[calc(var(--layout-header)+var(--space-6))] gap-2 md:scroll-mt-6"
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 id={headingId} className="text-fg-2 font-body text-sm">
          {label}
        </h3>
        {disabled ? null : (
          <div className="ml-auto flex gap-0.5 opacity-0 transition-opacity group-focus-within/sample:opacity-100 group-hover/sample:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100">
            <IconButton
              size="sm"
              label={`上移${label}`}
              disabled={index === 0}
              onClick={() => onMove(-1)}
            >
              <ArrowUp className="size-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton
              size="sm"
              label={`下移${label}`}
              disabled={index === count - 1}
              onClick={() => onMove(1)}
            >
              <ArrowDown className="size-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton size="sm" label={`将${label}复制为新样例`} onClick={onDuplicate}>
              <Copy className="size-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton size="sm" label={`删除${label}`} onClick={onRemove}>
              <Trash2 className="size-3.5" aria-hidden="true" />
            </IconButton>
          </div>
        )}
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <CodeBlockEditor
          mode="sample"
          caption="输入"
          className="lg:scroll-mt-20"
          copyLabel="复制输入"
          aria-label={`${label}输入`}
          dialogTitle={`${label} · 输入`}
          value={sample.input}
          readOnly={disabled}
          onChange={(input) => onChange({ input })}
        />
        <CodeBlockEditor
          mode="sample"
          caption="输出"
          copyLabel="复制输出"
          aria-label={`${label}输出`}
          dialogTitle={`${label} · 输出`}
          value={sample.output}
          readOnly={disabled}
          onChange={(output) => onChange({ output })}
        />
      </div>
      {sample.input === '' && sample.output === '' ? (
        <label className="text-fg-2 flex min-h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            aria-label={`确认${label} 的输入和输出均为空`}
            checked={sample.intentionallyEmpty}
            disabled={disabled}
            className="accent-primary focus-visible:outline-ring rounded-field size-4 shrink-0 focus-visible:outline-1 focus-visible:outline-offset-2"
            onChange={(event) => onChange({ intentionallyEmpty: event.currentTarget.checked })}
          />
          确认输入和输出均为空
        </label>
      ) : null}
      <RichMarkdownEditor
        aria-label={`${label}解释`}
        placeholder="样例解释"
        value={sample.explanationMarkdown}
        disabled={disabled}
        onChange={(explanationMarkdown) => onChange({ explanationMarkdown })}
      />
    </section>
  );
}
