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
};

export type EditableProblemSample = ProblemSampleContent & { editorId: number };

const emptySample: ProblemSampleContent = {
  input: '',
  output: '',
  explanationMarkdown: '',
};

// 样例长得像题面里的代码块，输入、输出左右并排，直接在块里打字；没有表单标签和必填报错，
// 空着的样例由公开检查指出。

export function ProblemSampleList({
  value,
  onChange,
  allocateEditorId,
  disabled = false,
}: {
  value: EditableProblemSample[];
  onChange: (update: (value: EditableProblemSample[]) => EditableProblemSample[]) => void;
  allocateEditorId: () => number;
  disabled?: boolean;
}) {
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
  };

  return (
    <div className="grid gap-6">
      {value.map((sample, index) => (
        <SampleBlock
          key={sample.editorId}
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
          variant="ghost"
          size="sm"
          className="text-fg-meta justify-self-start"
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
  index,
  count,
  sample,
  disabled,
  onChange,
  onMove,
  onDuplicate,
  onRemove,
}: {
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
    <section aria-labelledby={headingId} className="group/sample grid min-w-0 gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 id={headingId} className={count > 1 ? 'text-fg-meta font-body text-sm' : 'sr-only'}>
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
          copyLabel="复制输入"
          aria-label={`${label}输入`}
          value={sample.input}
          readOnly={disabled}
          onChange={(input) => onChange({ input })}
        />
        <CodeBlockEditor
          mode="sample"
          caption="输出"
          copyLabel="复制输出"
          aria-label={`${label}输出`}
          value={sample.output}
          readOnly={disabled}
          onChange={(output) => onChange({ output })}
        />
      </div>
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
