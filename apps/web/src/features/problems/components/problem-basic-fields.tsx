import {
  Button,
  Chip,
  cn,
  Dropdown,
  Label,
  TextArea,
  Tooltip,
  typographyVariants,
} from '@heroui/react';
import { ArrowDown, Check, ChevronDown, Pencil, Plus, X } from 'lucide-react';
import { memo, type ReactNode, useCallback, useState } from 'react';

import { RichMarkdownEditor } from '@/components/editors/rich-markdown-editor';
import { OptionFilter } from '@/components/option-filter';
import type { AdminProblem, ProblemDifficulty } from '@/generated/api';

import { codeModeLabels } from '../lib/code-mode';
import { problemTitleLimit } from '../lib/problem-identity';
import { sectionLabels, type StatementKey } from '../lib/statement-sections';
import { DifficultyIcon, difficultyLabel } from './difficulty-icon';
import { type EditableProblemSample, ProblemSampleList } from './problem-sample-list';
import { ProblemTagProperty } from './problem-tag-property';
import { StatementPasteDialog } from './statement-paste-dialog';
import type { useProblemWorkbenchSave } from './use-problem-workbench-save';

const difficulties: ReadonlyArray<ProblemDifficulty> = ['UNRATED', 'EASY', 'MEDIUM', 'HARD'];

type BasicProps = {
  form: ReturnType<typeof useProblemWorkbenchSave>['form'];
  ids: string;
  editable: boolean;
  onChange: () => void;
  codeMode: AdminProblem['codeMode'];
};

export function ProblemBasicHeader({
  onSamples,
  incompleteSamples,
  samples,
  onPickSample,
  ...props
}: BasicProps & {
  onSamples: () => void;
  incompleteSamples: boolean;
  samples: readonly EditableProblemSample[];
  onPickSample: (ordinal: number) => void;
}) {
  const statusId = props.ids + '-samples-status';
  const sampleCount = samples.length;
  const chooseSample = sampleCount > 1 && !incompleteSamples;
  const shortcut = (
    <Button
      variant="ghost"
      size="sm"
      className="ml-auto shrink-0 px-1.5"
      aria-label="样例"
      aria-describedby={statusId}
      {...(!chooseSample && { onPress: onSamples })}
    >
      <span className="tabular-nums">{sampleCount} 组样例</span>
      {chooseSample ? (
        <ChevronDown aria-hidden className="text-muted" />
      ) : (
        <ArrowDown aria-hidden className="text-muted size-3.5" />
      )}
    </Button>
  );
  return (
    <>
      <ProblemTitle {...props} />
      <div
        role="group"
        aria-label="题目属性"
        className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm"
      >
        <ProblemProperties {...props} />
        {chooseSample ? (
          <Dropdown>
            {shortcut}
            <Dropdown.Popover placement="bottom end" className="w-64 max-w-[calc(100vw-1.5rem)]">
              <SampleMenu samples={samples} onPickSample={onPickSample} />
            </Dropdown.Popover>
          </Dropdown>
        ) : (
          shortcut
        )}
        <span className="sr-only" id={statusId}>
          {!sampleCount ? '未添加' : incompleteSamples ? '待填写' : sampleCount + ' 组'}
        </span>
      </div>
    </>
  );
}

function SampleMenu({
  samples,
  onPickSample,
}: {
  samples: readonly EditableProblemSample[];
  onPickSample: (ordinal: number) => void;
}) {
  const menu = (
    <Dropdown.Menu
      aria-label="定位样例"
      className="max-h-64"
      renderEmptyState={() => (
        <p role="status" className="text-muted px-3 py-2 text-sm">
          没有匹配的样例
        </p>
      )}
    >
      {samples.map((sample, index) => {
        const label = '样例 ' + (index + 1);
        const snippet = (sample.input || sample.output).slice(0, 80);
        return (
          <Dropdown.Item
            key={sample.editorId}
            id={sample.editorId}
            textValue={label + ' ' + snippet}
            onAction={() => window.requestAnimationFrame(() => onPickSample(index + 1))}
          >
            <Label className="shrink-0">{label}</Label>
            <span aria-hidden className="text-muted min-w-0 truncate font-mono text-xs">
              {snippet}
            </span>
          </Dropdown.Item>
        );
      })}
    </Dropdown.Menu>
  );
  return samples.length > 7 ? (
    <OptionFilter includeKeys={false} label="搜索样例">
      {menu}
    </OptionFilter>
  ) : (
    menu
  );
}

const ProblemTitle = memo(function ProblemTitle({ form, ids, editable, onChange }: BasicProps) {
  const titleId = ids + '-title';
  return (
    <form.Field name="title">
      {(field) => {
        const title = field.state.value;
        const missing = editable && !title.trim();
        return (
          <div className="min-w-0" data-statement-part="title">
            <label
              htmlFor={titleId}
              className={cn(
                'group/title flex min-w-0 items-center gap-2 border-b border-transparent transition-colors motion-reduce:transition-none',
                editable &&
                  'hover:not-focus-within:border-foreground/30 focus-within:border-focus cursor-text',
                missing && 'border-danger',
              )}
            >
              <TextArea
                fullWidth={false}
                maxLength={problemTitleLimit}
                required={editable}
                aria-invalid={missing}
                aria-describedby={missing ? titleId + '-error' : undefined}
                id={titleId}
                aria-label="题目标题"
                rows={1}
                value={title}
                readOnly={!editable}
                placeholder="题目标题"
                onChange={(event) => {
                  // 标题是一行，粘贴时保留换行两侧的词界。
                  field.handleChange(event.target.value.replace(/\s*\n\s*/g, ' '));
                  onChange();
                }}
                onKeyDown={(event) => {
                  if (
                    event.key !== 'Enter' ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229
                  )
                    return;
                  event.preventDefault();
                  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
                  document.getElementById(ids + '-statement')?.focus();
                }}
                className="field-sizing-content min-w-0 resize-none border-0 bg-transparent px-0 py-1 text-xl leading-tight font-semibold tracking-tight shadow-none focus:grow focus:ring-0 aria-invalid:ring-0 sm:text-xl md:text-2xl dark:bg-transparent"
              />
              {editable &&
                (title.length >= problemTitleLimit - 50 ? (
                  <span aria-hidden className="text-muted ml-auto shrink-0 text-xs tabular-nums">
                    {title.length} / {problemTitleLimit}
                  </span>
                ) : (
                  <Pencil
                    aria-hidden
                    className="text-muted group-hover/title:text-foreground size-4 shrink-0 group-focus-within/title:invisible"
                  />
                ))}
            </label>
            {missing ? (
              <p
                id={titleId + '-error'}
                role="alert"
                className="text-danger-soft-foreground mt-1 text-sm"
              >
                标题不能为空，填写之前修改不会保存。
              </p>
            ) : null}
          </div>
        );
      }}
    </form.Field>
  );
});

const ProblemProperties = memo(function ProblemProperties({
  form,
  editable,
  onChange,
  codeMode,
}: BasicProps) {
  return (
    <>
      <Chip size="lg">
        <Chip.Label>
          <span className="sr-only">代码模式</span>
          {codeModeLabels[codeMode]}
        </Chip.Label>
      </Chip>
      <form.Field name="difficulty">
        {(field) =>
          editable ? (
            <Dropdown>
              <Button
                variant="ghost"
                size="sm"
                className="min-w-0 justify-start"
                aria-label={`难度：${difficultyLabel(field.state.value)}`}
              >
                <DifficultyIcon difficulty={field.state.value} />
                {difficultyLabel(field.state.value)}
                <ChevronDown className="text-muted" aria-hidden="true" />
              </Button>
              <Dropdown.Popover placement="bottom start" className="min-w-48">
                <Dropdown.Menu>
                  {difficulties.map((value) => (
                    <Dropdown.Item
                      id={value}
                      textValue={difficultyLabel(value)}
                      key={value}
                      onAction={() => {
                        field.handleChange(value);
                        onChange();
                      }}
                    >
                      <DifficultyIcon difficulty={value} />
                      <Label>{difficultyLabel(value)}</Label>
                      {value === field.state.value ? (
                        <Check className="text-default-foreground" aria-hidden="true" />
                      ) : null}
                    </Dropdown.Item>
                  ))}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          ) : (
            difficultyLabel(field.state.value)
          )
        }
      </form.Field>
      <form.Field name="tags">
        {(field) => (
          <div className="order-last w-full min-w-0 @lg:order-none @lg:w-auto @lg:flex-1">
            <ProblemTagProperty
              value={field.state.value}
              disabled={!editable}
              onChange={(value) => {
                field.handleChange(value);
                onChange();
              }}
            />
          </div>
        )}
      </form.Field>
    </>
  );
});

// 题面、样例和工具栏独立订阅所需数据，避免每次输入都重绘所有编辑器。
export const ProblemBasicFields = memo(function ProblemBasicFields({
  form,
  ids,
  editable,
  onChange,
  autosave,
  focusEmptyStatement,
  allocateSampleEditorId,
  sampleBlockReason,
}: BasicProps & {
  autosave: boolean;
  focusEmptyStatement: boolean;
  allocateSampleEditorId: () => number;
  sampleBlockReason: string | undefined;
}) {
  const statementId = ids + '-statement';
  const samplesId = ids + '-samples';
  const [expanded, setExpanded] = useState<Partial<Record<StatementKey, boolean>>>({});

  const changeSamples = useCallback(
    (update: (samples: EditableProblemSample[]) => EditableProblemSample[]) => {
      form.setFieldValue('samples', update);
      onChange();
    },
    [form, onChange],
  );

  const markdownField = (name: StatementKey) => {
    const primary = name === 'statementMarkdown';
    const required = name !== 'constraintsMarkdown' && name !== 'hintMarkdown';
    const label = sectionLabels[name];
    const id = primary ? statementId : ids + '-' + name;
    function heading(value: string) {
      return (
        <h3 className={typographyVariants({ type: 'body-sm', weight: 'medium' }).base()}>
          {label}
          {editable && required && (
            <span
              aria-hidden
              className={cn('text-danger-soft-foreground ml-1', value.trim() && 'invisible')}
            >
              *
            </span>
          )}
        </h3>
      );
    }
    function renderToolbar(controls: ReactNode, value: string) {
      return (
        <div className="bg-surface-secondary/60 flex min-h-11 flex-wrap items-center gap-x-1 rounded-t-[inherit] border-b py-1 pr-1 pl-3 @md:gap-x-3 @md:pr-2 @md:pl-4">
          <div className={controls ? 'basis-full @sm:basis-auto' : undefined}>{heading(value)}</div>
          {controls && <span aria-hidden className="bg-border hidden h-4 w-px @sm:block" />}
          {controls}
          {editable && (
            <div className="ml-auto">
              <StatementPasteDialog
                getValues={() => form.state.values}
                autosave={autosave}
                onApply={(parts, samples) => {
                  for (const part of parts) form.setFieldValue(part.field, part.text);
                  if (samples.length) {
                    const added = samples.map((sample) => ({
                      ...sample,
                      editorId: allocateSampleEditorId(),
                    }));
                    form.setFieldValue('samples', (current) => [...current, ...added]);
                  }
                  onChange();
                }}
              />
            </div>
          )}
        </div>
      );
    }

    return (
      <form.Field name={name}>
        {(field) => {
          const emptyOptional = !required && !field.state.value && !field.state.meta.errors.length;
          if (emptyOptional && !expanded[name]) {
            return editable ? (
              <Button
                id={id + '-add'}
                size="sm"
                variant="ghost"
                className="text-default-foreground"
                onPress={() => setExpanded((open) => ({ ...open, [name]: true }))}
              >
                <Plus aria-hidden />
                添加{label}
              </Button>
            ) : null;
          }
          return (
            <div
              data-statement-part={name}
              className={cn(
                'min-w-0',
                !primary && 'grid grid-rows-[auto_1fr] gap-2',
                !required && 'grow basis-full @3xl:basis-[45%]',
              )}
            >
              {!primary && (
                <div
                  className={cn('flex items-center justify-between gap-2', !required && 'min-h-8')}
                >
                  {heading(field.state.value)}
                  {editable && emptyOptional && (
                    <Tooltip delay={350}>
                      <Button
                        variant="ghost"
                        size="sm"
                        isIconOnly
                        aria-label={'收起' + label}
                        onPress={() => {
                          setExpanded((open) => ({ ...open, [name]: false }));
                          requestAnimationFrame(() =>
                            document.getElementById(id + '-add')?.focus(),
                          );
                        }}
                      >
                        <X aria-hidden />
                      </Button>
                      <Tooltip.Content>收起{label}</Tooltip.Content>
                    </Tooltip>
                  )}
                </div>
              )}
              <RichMarkdownEditor
                id={id}
                aria-label={label}
                required={required}
                {...(primary
                  ? {
                      renderToolbar: (controls: ReactNode) =>
                        renderToolbar(controls, field.state.value),
                    }
                  : {})}
                initialFocus={primary ? focusEmptyStatement : !!expanded[name]}
                className={cn(
                  'bg-surface dark:bg-surface text-surface-foreground hover:not-focus-within:border-foreground/25 focus-within:border-focus transition-colors duration-[120ms] focus-within:ring-0 motion-reduce:transition-none [&_.tiptap]:px-3.5 [&_.tiptap]:py-3',
                  primary
                    ? '[&_.tiptap]:min-h-36 [&_.tiptap]:px-4 [&_.tiptap]:py-3'
                    : '[&_.tiptap]:h-full [&_.tiptap]:min-h-16 [&>div]:h-full',
                )}
                value={field.state.value}
                disabled={!editable}
                onChange={(value) => {
                  // 删除最后一个字符时保留编辑器和撤销历史，只有主动收起才移除它。
                  if (!required && !value) setExpanded((open) => ({ ...open, [name]: true }));
                  field.handleChange(value);
                  onChange();
                }}
              />
            </div>
          );
        }}
      </form.Field>
    );
  };

  return (
    <>
      <section aria-label="题面" className="mt-4 grid min-w-0 gap-4">
        <h2 className="sr-only">题面</h2>
        {markdownField('statementMarkdown')}
        <div className="grid min-w-0 gap-4 @3xl:grid-cols-2">
          {markdownField('inputDescriptionMarkdown')}
          {markdownField('outputDescriptionMarkdown')}
        </div>
        <div className="flex min-w-0 flex-wrap items-stretch gap-3 empty:hidden @md:gap-x-4">
          {markdownField('constraintsMarkdown')}
          {markdownField('hintMarkdown')}
        </div>
      </section>

      <section
        id={samplesId}
        aria-label="样例"
        tabIndex={-1}
        className="mt-5 grid min-w-0 gap-3 border-t pt-4 outline-none"
      >
        <form.Subscribe selector={(state) => state.values.samples}>
          {(samples) => (
            <>
              <h2
                className={typographyVariants({ type: 'h6' }).base({
                  class: editable || samples.length ? 'sr-only' : undefined,
                })}
              >
                样例
              </h2>
              {sampleBlockReason && !samples.length && (
                <p role="alert" className="text-warning-soft-foreground text-sm">
                  {sampleBlockReason}
                </p>
              )}
              <ProblemSampleList
                key={form.options.defaultValues?.samples[0]?.editorId ?? 0}
                value={samples}
                allocateEditorId={allocateSampleEditorId}
                idPrefix={samplesId}
                disabled={!editable}
                blocked={!!sampleBlockReason}
                onChange={changeSamples}
              />
            </>
          )}
        </form.Subscribe>
      </section>
    </>
  );
});
