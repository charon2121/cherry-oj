import { ClipboardPaste } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';

import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';

import {
  maxProblemSamples,
  type SampleContent,
  sectionLabels,
  splitStatement,
  type StatementKey,
  type StatementPart,
} from '../lib/statement-sections';

const example =
  '## 题目描述\n给定一个整数序列，求所有元素之和。\n\n## 输入格式\n第一行是整数 n，第二行是 n 个整数。\n\n## 输出格式\n输出一个整数。';

export function StatementPasteDialog({
  values,
  onApply,
  autosave,
}: {
  values: Record<StatementKey, string> & { samples: readonly SampleContent[] };
  onApply: (parts: StatementPart[], samples: SampleContent[]) => void;
  autosave: boolean;
}) {
  const prefix = useId();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState('');
  const [choices, setChoices] = useState<Partial<Record<StatementKey | 'samples', boolean>>>({});
  const input = useRef<HTMLTextAreaElement>(null);
  const { parts, samples, error } = useMemo(() => splitStatement(source), [source]);
  const selected = parts.filter(({ field }) => choices[field] ?? !values[field].trim());
  const replaced = selected.filter(({ field }) => values[field].trim()).length;
  const room = maxProblemSamples - values.samples.length;
  const includeSamples =
    samples.length > 0 && samples.length <= room && (choices.samples ?? !values.samples.length);
  const count = selected.length + (includeSamples ? samples.length : 0);
  function reset() {
    setChoices({});
    setSource('');
    setOpen(false);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setChoices({});
      }}
    >
      <DialogTrigger
        render={
          <Button
            title={source ? '继续粘贴' : '粘贴题面'}
            variant="ghost"
            className="text-secondary-foreground hover:bg-foreground/5 size-8 p-0 text-[0.8125rem] @sm:w-auto @sm:px-2"
          />
        }
      >
        <ClipboardPaste aria-hidden />
        <span className="sr-only @sm:not-sr-only">{source ? '继续粘贴' : '粘贴题面'}</span>
      </DialogTrigger>
      <DialogContent initialFocus={input} className="scroll-pb-24 gap-4 max-sm:p-4 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>粘贴题面</DialogTitle>
          <DialogDescription>
            标题单独占一行。可识别题目描述、输入格式、输出格式、数据范围和提示，以及成对的样例输入和样例输出。
          </DialogDescription>
        </DialogHeader>
        <FormField label="题面文本或 Markdown" error={error} invalid={!!error}>
          <Textarea
            ref={input}
            placeholder={example}
            value={source}
            rows={6}
            className="font-mono"
            onChange={(event) => {
              setSource(event.target.value);
              setChoices({});
            }}
          />
        </FormField>
        {parts.length > 0 && (
          <fieldset className="grid min-w-0 gap-1">
            <legend className="mb-1 text-sm font-semibold">选择要填入的内容</legend>
            {parts.map(({ field, text }) => {
              const existing = !!values[field].trim();
              const checked = selected.some((part) => part.field === field);
              return (
                <label
                  htmlFor={prefix + field}
                  key={field}
                  className="hover:bg-muted grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1 rounded-lg p-2 text-sm font-semibold"
                >
                  <Checkbox
                    id={prefix + field}

                    className="row-span-2 mt-1"
                    checked={checked}
                    onCheckedChange={(next) => setChoices({ ...choices, [field]: next })}
                  />
                  {sectionLabels[field]}
                  {existing && (
                    <span
                      className={
                        checked
                          ? 'text-xs text-amber-800 dark:text-amber-400'
                          : 'text-muted-foreground text-xs'
                      }
                    >
                      {checked ? '将覆盖已有内容' : '保留已有内容'}
                    </span>
                  )}
                  <span className="text-muted-foreground col-start-2 col-end-4 max-h-24 overflow-auto text-xs font-normal wrap-anywhere whitespace-pre-wrap">
                    {text}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
        {samples.length > 0 && (
          <div className="grid min-w-0 gap-2">
            <label
              htmlFor={prefix + 'samples'}
              className="flex cursor-pointer items-center gap-2 text-sm font-semibold"
            >
              <Checkbox
                id={prefix + 'samples'}

                disabled={samples.length > room}
                checked={includeSamples}
                onCheckedChange={(next) => setChoices({ ...choices, samples: next })}
              />
              追加 {samples.length} 组样例
            </label>
            {samples.length > room ? (
              <p role="alert" className="text-destructive text-xs">
                每题最多 {maxProblemSamples} 组，还可追加 {room} 组。
              </p>
            ) : (
              <p className="text-muted-foreground text-xs">
                预览中 ␣ 表示空格，⇥ 表示制表符，↵ 表示换行。
              </p>
            )}
            <ol className="grid max-h-48 min-w-0 gap-2 overflow-auto">
              {samples.map((sample, index) => (
                <li
                  key={index}
                  className="grid min-w-0 gap-2 rounded-lg border p-2 text-xs sm:grid-cols-2"
                >
                  <SamplePreview label={'输入 ' + (index + 1)} text={sample.input} />
                  <SamplePreview label={'输出 ' + (index + 1)} text={sample.output} />
                  {sample.explanationMarkdown && (
                    <p className="text-muted-foreground col-span-full wrap-anywhere whitespace-pre-wrap">
                      {sample.explanationMarkdown}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
        <DialogFooter className="bg-popover sticky -bottom-4 z-10 -mb-4 pt-3 pb-4 sm:-bottom-6 sm:-mb-6 sm:pt-4 sm:pb-6">
          <span className="text-muted-foreground mr-auto text-xs max-sm:w-full">
            {parts.length + samples.length > 0 && !count && samples.length <= room
              ? '请勾选要填入的内容'
              : autosave
                ? '填入后自动保存到私有草稿'
                : '填入后仍需手动保存才会生效'}
          </span>
          <Button variant="outline" onClick={reset} size="lg">
            取消
          </Button>
          <Button
            disabled={!count}
            onClick={() => {
              onApply(selected, includeSamples ? samples : []);
              reset();
            }}
            size="lg"
          >
            {replaced
              ? '填入并覆盖 ' + replaced + ' 项'
              : count
                ? '填入 ' + count + ' 项'
                : '填入题面'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SamplePreview({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <span className="text-muted-foreground">{label}</span>
      <code className="wrap-anywhere whitespace-pre-wrap">
        {text === ''
          ? '（空）'
          : text.replaceAll(' ', '␣').replaceAll('\t', '⇥').replaceAll('\n', '↵\n')}
      </code>
    </div>
  );
}
