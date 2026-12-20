import {
  Button,
  Chip,
  cn,
  Disclosure,
  errorMessageVariants,
  FieldError,
  InputGroup,
  Label,
  Spinner,
  TextArea,
  TextField,
  Typography,
  typographyVariants,
} from '@heroui/react';
import { FilePlus2, Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { FormField } from '@/components/form-field';
import { SelectField } from '@/components/select-field';
import { editorSyntax } from '@/features/languages/language';
import type { AdminProblem, AnswerPlan } from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';

import { useSavedReference } from '../hooks/use-saved-reference';
import {
  type AnswerDraft,
  type AnswerIssue,
  maxAnswerCases,
  newAnswerDraft,
  readAnswerFiles,
  validateAnswers,
} from '../lib/answer-plan';
import { hasLocalLanguageIssue } from '../lib/publish-check-status';
import { nextTestcaseName, utf8Size } from '../lib/test-data-draft';
import { AuthoringLimits } from './authoring-limits';
import { ConfirmationDialog } from './problem-workbench-dialogs';
import { SavedReference } from './saved-reference';

type Props = {
  problem: AdminProblem;
  draft: AnswerDraft | undefined;
  onChange: (draft: AnswerDraft | undefined) => void;
  onGenerate: (plan: AnswerPlan) => void;
  disabled: boolean;
  generationBlocked: boolean;
  loading: boolean;
};

export function AnswerPlanEditor({
  problem,
  draft,
  onChange,
  onGenerate,
  disabled,
  generationBlocked,
  loading,
}: Props) {
  const value = draft ?? newAnswerDraft(problem.allowedLanguages[0]?.id ?? '');
  const { cases, languageId, limits, sources } = value;
  const updating = Boolean(value.updateDigest);

  const index = Math.min(value.selected ?? 0, Math.max(0, cases.length - 1));
  const point = cases[index];
  const [remove, setRemove] = useState<'case' | 'all'>();
  const [error, setError] = useState<AnswerIssue>();
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLButtonElement>(null);
  const filename = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const program = useRef<HTMLElement>(null);
  const uploadError = useId();
  const read = useRef<AbortController | null>(null);
  useEffect(() => () => read.current?.abort(), []);
  // 切换到出错的测试点或展开限制后，再定位新渲染的字段。
  useEffect(() => {
    if (!error) return;
    function target(issue: AnswerIssue) {
      switch (issue.field) {
        case 'cases':
          return upload.current?.disabled ? input.current : upload.current;
        case 'name':
          return filename.current;
        case 'input':
          return input.current;
        case 'referenceSource':
          return program.current?.querySelector<HTMLElement>('[role="textbox"]');
        case 'limits':
          return program.current?.querySelector<HTMLElement>(
            `[data-plan-field="limits.${issue.key}"]`,
          );
      }
    }
    const field = target(error);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'center' });
  }, [error]);
  const busy = loading || reading;
  const locked = busy || disabled;
  const language = problem.allowedLanguages.find((item) => item.id === languageId);
  const local = sources[languageId];
  const saved = useSavedReference(
    problem,
    languageId,
    !language || disabled || generationBlocked || local
      ? false
      : local === undefined
        ? 'preview'
        : changeSource,
  );
  const referenceSource = local || saved.source || '';
  const setupIssue = !language
    ? '请重新选择已配置的作答语言。'
    : hasLocalLanguageIssue(problem.codeMode, language)
      ? '请先在程序区补齐驱动，并检查语言前缀。'
      : problem.codeMode === 'CORE' &&
          utf8Size((language.solutionPrefix ?? '') + referenceSource) > authoringLimits.sourceBytes
        ? `标程与语言前缀合计不能超过 ${authoringLimits.sourceBytes / 1024} KiB。`
        : undefined;
  function update(change: Partial<AnswerDraft>) {
    setError(undefined);
    onChange({ ...value, ...change, ...(change.limits && { limitsEdited: true }) });
  }
  function changeSource(source: string) {
    update({ sources: { ...sources, [languageId]: source } });
  }
  function changePoint(next: AnswerPlan['cases'][number]) {
    update({ cases: cases.map((item, i) => (i === index ? next : item)) });
  }
  function add() {
    update({
      cases: [...cases, { name: nextTestcaseName(cases), input: '' }],
      selected: cases.length,
    });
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
      update({ cases: [...cases, ...added], selected: cases.length });
    } catch (reason) {
      if (!controller.signal.aborted)
        setError({
          field: 'cases',
          message: reason instanceof Error ? reason.message : '文件读取失败，请重试。',
        });
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }
  function submit() {
    if (locked || generationBlocked || setupIssue || saved.loading) return;
    const plan: AnswerPlan = { mode: 'ANSWERS_ONLY', languageId, limits, cases, referenceSource };
    const issue = validateAnswers(plan);
    if (issue) {
      setError(issue);
      if ('index' in issue) onChange({ ...value, selected: issue.index });
      if (issue.field === 'limits') setExpanded(true);
      return;
    }
    setError(undefined);
    onGenerate(plan);
  }
  return (
    <div className="@container grid min-w-0 grid-cols-1 gap-3 [&_:focus]:scroll-mb-24">
      <div className="grid min-w-0 grid-cols-1 gap-5 pt-1 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section
          className={cn('grid min-w-0 gap-3', point ? 'content-start' : 'grid-rows-[auto_1fr]')}
        >
          <div className="flex min-h-7 flex-wrap items-center gap-x-2">
            <h3 className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}>
              输入文件
            </h3>
            <Chip size="sm" variant="soft" className="tabular-nums">
              {cases.length} / {maxAnswerCases}
            </Chip>
            <span className="text-muted ml-auto text-xs">
              UTF-8 · 每份 ≤ {authoringLimits.trialBytes / 1024} KiB
            </span>
          </div>
          {!updating && (
            <section
              aria-label="输入文件拖放区"
              className={cn(
                'flex flex-wrap gap-2',
                !point &&
                  'bg-surface-secondary/30 min-h-36 content-center justify-center rounded-lg border border-dashed px-3 py-6 @3xl:min-h-72',
                dragging && 'bg-accent-soft outline-focus rounded-lg outline-2',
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
              <input
                ref={files}
                type="file"
                multiple
                accept=".in"
                aria-label="选择输入文件"
                hidden
                disabled={locked || cases.length >= maxAnswerCases}
                onChange={(e) => {
                  void load(Array.from(e.currentTarget.files ?? []));
                  e.currentTarget.value = '';
                }}
              />
              {!point && (
                <Typography type="body-sm" color="muted" align="center" className="w-full pb-1">
                  拖入 .in 文件
                </Typography>
              )}
              <Button
                ref={upload}
                {...(error?.field === 'cases' && { 'aria-describedby': uploadError })}
                variant="outline"
                isDisabled={locked || cases.length >= maxAnswerCases}
                isPending={reading}
                onPress={() => files.current?.click()}
                className="min-w-0"
              >
                {reading ? <Spinner size="sm" color="current" /> : <Upload aria-hidden />}
                选择 .in 文件
              </Button>
              <Button
                variant="outline"
                isDisabled={locked || cases.length >= maxAnswerCases}
                onPress={add}
                className="min-w-0"
              >
                <FilePlus2 aria-hidden />
                手填输入
              </Button>
              {error?.field === 'cases' && (
                <p
                  id={uploadError}
                  role="alert"
                  className={cn(
                    errorMessageVariants(),
                    'w-full wrap-anywhere',
                    !point && 'text-center',
                  )}
                >
                  {error.message}
                </p>
              )}
            </section>
          )}
          {point && (
            <>
              <div className="flex min-w-0 items-end gap-2">
                <SelectField
                  className="min-w-0 flex-1"
                  searchLabel="搜索测试输入"
                  label={'测试输入 · ' + cases.length + ' 组'}
                  value={String(index)}
                  items={cases.map(({ name }, i) => ({
                    value: String(i),
                    label: i + 1 + ' · ' + name + '.in',
                  }))}
                  disabled={locked}
                  onValueChange={(id) => update({ selected: Number(id) })}
                />
                {!updating && (
                  <Button variant="ghost" isDisabled={locked} onPress={() => setRemove('case')}>
                    移除
                  </Button>
                )}
              </div>
              {!updating && (
                <TextField
                  value={point.name}
                  isInvalid={error?.field === 'name'}
                  isDisabled={locked}
                  onChange={(name) => changePoint({ ...point, name })}
                  fullWidth
                >
                  <Label>文件主名</Label>
                  <InputGroup>
                    <InputGroup.Input
                      ref={filename}
                      maxLength={124}
                      className="min-w-0 font-mono"
                    />
                    <InputGroup.Suffix className="font-mono">.in</InputGroup.Suffix>
                  </InputGroup>
                  {error?.field === 'name' && <FieldError>{error.message}</FieldError>}
                </TextField>
              )}
              <FormField
                label="输入内容"
                error={error?.field === 'input' && error.message}
                description={point.input ? undefined : updating ? '空输入' : '留空将传入空输入。'}
              >
                <TextArea
                  ref={input}
                  className="min-h-32 font-mono leading-6"
                  value={point.input}
                  readOnly={updating}
                  disabled={locked}
                  onChange={(e) => changePoint({ ...point, input: e.target.value })}
                />
              </FormField>
            </>
          )}
        </section>
        <section ref={program} className="grid min-w-0 content-start gap-2">
          <h3
            className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base({
              class: 'flex min-h-7 items-center',
            })}
          >
            标准程序
          </h3>
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <SelectField
              className="min-w-0 flex-1 [&_button]:w-full"
              label="标程语言"
              labelPlacement="hidden"
              searchLabel="搜索语言"
              searchKeys
              disabled={locked}
              items={problem.allowedLanguages.map((l) => ({ value: l.id, label: l.displayName }))}
              value={languageId}
              onValueChange={(id) => update({ languageId: id })}
            />
            <SavedReference value={saved} />
          </div>
          {setupIssue && (
            <p role="alert" className="text-danger-soft-foreground text-sm">
              {setupIssue}
            </p>
          )}
          {error?.field === 'referenceSource' && (
            <p role="alert" className={errorMessageVariants()}>
              {error.message}
            </p>
          )}
          {language && (
            <CodeBlockEditor
              key={languageId}
              mode="code"
              size="compact"
              language={editorSyntax(languageId)}
              caption={problem.codeMode === 'CORE' ? '函数或类' : '完整程序'}
              aria-label={language.displayName + ' 生成答案的标程'}
              readOnly={locked}
              value={referenceSource}
              onChange={changeSource}
            />
          )}
          <Disclosure isExpanded={expanded} onExpandedChange={setExpanded}>
            <Disclosure.Heading>
              <Button
                slot="trigger"
                variant="ghost"
                className="w-full flex-wrap justify-start gap-x-2 px-1"
              >
                本次运行限制
                <span className="text-muted font-normal tabular-nums">
                  CPU {limits.cpuNs / 1e9} 秒 · {limits.memoryBytes / 1048576} MiB
                </span>
                <Disclosure.Indicator className="ml-auto" />
              </Button>
            </Disclosure.Heading>
            <Disclosure.Content>
              <Disclosure.Body>
                <fieldset disabled={locked} className="min-w-0 py-2">
                  <AuthoringLimits
                    limits={limits}
                    error={error?.field === 'limits' ? error : undefined}
                    onChange={(next) => update({ limits: next })}
                  />
                </fieldset>
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
        </section>
      </div>
      <div className="border-border bg-background sticky bottom-0 flex flex-wrap items-center gap-2 border-t py-2">
        <div className="min-w-0 flex-1 basis-40 text-sm">
          <Typography type="body-sm" color="muted">
            仅生成候选答案，未独立验题。
          </Typography>
        </div>
        {draft && (
          <Button variant="ghost" isDisabled={busy} onPress={() => setRemove('all')}>
            {updating ? '重置标程和限制' : '放弃本次输入'}
          </Button>
        )}
        <Button
          isDisabled={locked || generationBlocked || !!setupIssue || saved.loading}
          isPending={loading}
          onPress={submit}
          size="lg"
        >
          {loading && <Spinner size="sm" color="current" />}
          {updating ? '生成答案' : '生成候选答案'}
        </Button>
      </div>
      <ConfirmationDialog
        open={remove !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemove(undefined);
        }}
        title={remove === 'case' ? '移除这组输入' : updating ? '重置标程和限制' : '放弃本次输入'}
        description={
          remove === 'case'
            ? '将移除 ' + point?.name + '.in 的内容。'
            : updating
              ? '保留选中的测试点，清空本次更新的临时标程并恢复默认限制。'
              : '将清空本次输入和临时标程，已提交的任务不受影响。'
        }
        confirmLabel={remove === 'case' ? '移除' : updating ? '重置' : '放弃'}
        onConfirm={() => {
          if (remove === 'case') update({ cases: cases.filter((_, i) => index !== i) });
          else {
            onChange(
              updating
                ? {
                    ...newAnswerDraft(languageId),
                    cases,
                    ...(value.updateDigest && { updateDigest: value.updateDigest }),
                  }
                : undefined,
            );
            setError(undefined);
          }
          setRemove(undefined);
        }}
      />
    </div>
  );
}
