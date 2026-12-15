import { useEffect, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { FormField } from '@/components/form-field';
import { SelectField } from '@/components/select-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { editorSyntax } from '@/features/languages/language';
import type { AdminProblem, AnswerPlan } from '@/generated/api';
import { cn } from '@/lib/utils';

import {
  type AnswerDraft,
  maxAnswerCases,
  newAnswerDraft,
  readAnswerFiles,
  validateAnswers,
} from '../lib/answer-plan';
import { hasLocalLanguageIssue } from '../lib/publish-check-status';
import { utf8Size } from '../lib/test-data-draft';
import { AuthoringLimits } from './authoring-limits';
import { ConfirmationDialog, LoadReference } from './problem-workbench-dialogs';

type Props = {
  problem: AdminProblem;
  draft: AnswerDraft | undefined;
  onChange: (draft: AnswerDraft | undefined) => void;
  onGenerate: (plan: AnswerPlan) => void;
  disabled: boolean;
  loading: boolean;
};

export function AnswerPlanEditor({
  problem,
  draft,
  onChange,
  onGenerate,
  disabled,
  loading,
}: Props) {
  const value = draft ?? newAnswerDraft(problem.allowedLanguages[0]?.id ?? '');
  const { cases, languageId, limits, sources } = value;
  const referenceSource = sources[languageId] ?? '';
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, Math.max(0, cases.length - 1));
  const point = cases[index];
  const [remove, setRemove] = useState<'case' | 'all'>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const read = useRef<AbortController | null>(null);
  useEffect(() => () => read.current?.abort(), []);
  const busy = loading || reading;
  const locked = busy || disabled;
  const language = problem.allowedLanguages.find((item) => item.id === languageId);
  const setupIssue = !language
    ? '请重新选择已配置的作答语言。'
    : hasLocalLanguageIssue(problem.codeMode, language)
      ? '请先在语言配置中补齐核心代码驱动和语言前缀。'
      : problem.codeMode === 'CORE' &&
          utf8Size((language.solutionPrefix ?? '') + referenceSource) > 65536
        ? '标程与语言前缀合计不能超过 64 KiB。'
        : undefined;
  function update(change: Partial<AnswerDraft>) {
    setError('');
    onChange({ ...value, ...change });
  }
  function changeSource(source: string) {
    update({ sources: { ...sources, [languageId]: source } });
  }
  function changePoint(next: AnswerPlan['cases'][number]) {
    update({ cases: cases.map((item, i) => (i === index ? next : item)) });
  }
  function add() {
    let number = cases.length + 1;
    while (cases.some((item) => item.name === String(number).padStart(2, '0'))) number++;
    update({ cases: [...cases, { name: String(number).padStart(2, '0'), input: '' }] });
    setSelected(cases.length);
    window.requestAnimationFrame(() => input.current?.focus());
  }
  async function load(batch: File[]) {
    if (!batch.length || locked) return;
    const controller = new AbortController();
    read.current = controller;
    setReading(true);
    try {
      const added = await readAnswerFiles(batch, cases);
      if (controller.signal.aborted) return;
      update({ cases: [...cases, ...added] });
      setSelected(cases.length);
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(reason instanceof Error ? reason.message : '文件读取失败，请重试。');
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }
  function submit() {
    if (locked || setupIssue) return;
    const plan: AnswerPlan = { mode: 'ANSWERS_ONLY', languageId, limits, cases, referenceSource };
    const issue = validateAnswers(plan);
    if (issue) {
      setError(issue.message);
      if (issue.index !== undefined) setSelected(issue.index);
      if (issue.limits) setExpanded(true);
      return;
    }
    setError('');
    onGenerate(plan);
  }
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 [&_:focus]:scroll-mb-24">
      <div className="grid min-w-0 grid-cols-1 gap-6 pt-2 lg:grid-cols-2">
        <section
          className={cn('grid min-w-0 gap-3', point ? 'content-start' : 'grid-rows-[auto_1fr]')}
        >
          <div className="flex min-h-7 flex-wrap items-center gap-x-3">
            <h3 className="text-sm font-semibold">输入文件</h3>
            <span className="text-muted-foreground text-xs">
              最多 {maxAnswerCases} 组 · UTF-8 · 每份 ≤ 64 KiB
            </span>
          </div>
          <section
            aria-label="输入文件拖放区"
            className={cn(
              'flex flex-wrap gap-2',
              !point &&
                'bg-muted/30 min-h-36 items-center justify-center rounded-lg border border-dashed px-4 py-6 lg:min-h-72',
              dragging && 'bg-accent outline-ring rounded-lg outline-2',
            )}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = locked ? 'none' : 'copy';
              setDragging(!locked);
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
              void load(Array.from(event.dataTransfer.files));
            }}
          >
            <Input
              ref={files}
              type="file"
              multiple
              accept=".in"
              aria-label="选择输入文件"
              className="sr-only size-px p-0"
              tabIndex={-1}
              disabled={locked || cases.length >= maxAnswerCases}
              onChange={(e) => {
                void load(Array.from(e.currentTarget.files ?? []));
                e.currentTarget.value = '';
              }}
            />
            <Button
              variant="outline"
              disabled={locked || cases.length >= maxAnswerCases}
              loading={reading}
              onClick={() => files.current?.click()}
              size="lg"
            >
              选择 .in 文件
            </Button>
            <Button
              variant="outline"
              disabled={locked || cases.length >= maxAnswerCases}
              onClick={add}
              size="lg"
            >
              手填输入
            </Button>
          </section>
          {point && (
            <>
              <div className="flex min-w-0 items-end gap-2">
                <SelectField
                  className="min-w-0 flex-1"
                  label={'测试输入 · ' + cases.length + ' 组'}
                  value={String(index)}
                  items={cases.map(({ name }, i) => ({
                    value: String(i),
                    label: i + 1 + ' · ' + name + '.in',
                  }))}
                  onValueChange={(id) => setSelected(Number(id))}
                />
                <Button variant="ghost" disabled={locked} onClick={() => setRemove('case')}>
                  移除
                </Button>
              </div>
              <FormField label="文件主名" description="不含 .in 后缀">
                <Input
                  value={point.name}
                  disabled={locked}
                  onChange={(e) => changePoint({ ...point, name: e.target.value })}
                />
              </FormField>
              <FormField
                label="输入内容"
                description={point.input ? undefined : '留空将传入空输入。'}
              >
                <Textarea
                  ref={input}
                  className="min-h-24 font-mono leading-6"
                  value={point.input}
                  disabled={locked}
                  onChange={(e) => changePoint({ ...point, input: e.target.value })}
                />
              </FormField>
            </>
          )}
        </section>
        <section className="grid min-w-0 content-start gap-2">
          <h3 className="flex min-h-7 items-center text-sm font-semibold">标准程序</h3>
          <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
            <summary className="text-secondary-foreground cursor-pointer text-sm">
              本次运行限制 · CPU {limits.cpuNs / 1e9} 秒 · {limits.memoryBytes / 1048576} MiB
            </summary>
            <fieldset disabled={locked} className="mt-2 min-w-0">
              <AuthoringLimits limits={limits} onChange={(next) => update({ limits: next })} />
            </fieldset>
          </details>
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <SelectField
              className="min-w-0 flex-1"
              label="标程语言"
              disabled={locked}
              items={problem.allowedLanguages.map((l) => ({ value: l.id, label: l.displayName }))}
              value={languageId}
              onValueChange={(id) => update({ languageId: id })}
            />
            {!locked && !referenceSource && language && (
              <LoadReference
                key={languageId + ':' + problem.rowVersion}
                problem={problem}
                languageId={languageId}
                onLoad={changeSource}
              />
            )}
          </div>
          {setupIssue && (
            <p role="alert" className="text-destructive text-sm">
              {setupIssue}
            </p>
          )}
          {language && (
            <CodeBlockEditor
              key={languageId}
              mode="code"
              size="compact"
              language={editorSyntax(languageId)}
              caption={problem.codeMode === 'CORE' ? '标程 · 函数或类' : '标程 · 完整程序'}
              aria-label={language.displayName + ' 生成答案的标程'}
              readOnly={locked}
              value={referenceSource}
              onChange={changeSource}
            />
          )}
        </section>
      </div>
      <div className="border-border bg-background sticky bottom-0 flex flex-wrap items-center gap-2 border-t py-2">
        <div className="min-w-0 flex-1 basis-40 text-xs">
          {error ? (
            <p role="alert" className="text-destructive wrap-anywhere">
              {error}
            </p>
          ) : (
            <p className="text-muted-foreground">
              输入和标程仅用于本次任务。答案未经独立验题，核对后再应用。
            </p>
          )}
        </div>
        {draft && (
          <Button variant="ghost" disabled={busy} onClick={() => setRemove('all')}>
            放弃本次输入
          </Button>
        )}
        <Button disabled={locked || !!setupIssue} loading={loading} onClick={submit} size="lg">
          生成候选答案
        </Button>
      </div>
      <ConfirmationDialog
        open={remove !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemove(undefined);
        }}
        title={remove === 'case' ? '移除这组输入' : '放弃本次输入'}
        description={
          remove === 'case'
            ? '将移除 ' + point?.name + '.in 的内容。'
            : '将清空本次输入和临时标程，已提交的任务不受影响。'
        }
        confirmLabel={remove === 'case' ? '移除' : '放弃'}
        onConfirm={() => {
          if (remove === 'case') update({ cases: cases.filter((_, i) => index !== i) });
          else {
            onChange(undefined);
            setSelected(0);
            setError('');
          }
          setRemove(undefined);
        }}
      />
    </div>
  );
}
