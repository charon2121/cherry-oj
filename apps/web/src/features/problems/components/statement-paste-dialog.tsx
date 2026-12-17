import { Button, Checkbox, Modal, TextArea, Typography } from '@heroui/react';
import { ClipboardPaste } from 'lucide-react';
import { useMemo, useState } from 'react';

import { FormField } from '@/components/form-field';

import {
  maxProblemSamples,
  type SampleContent,
  sectionLabels,
  splitStatement,
  type StatementKey,
  type StatementPart,
} from '../lib/statement-sections';

function focusPasteInput(node: HTMLTextAreaElement | null) {
  node?.focus({ preventScroll: true });
}

export function StatementPasteDialog({
  getValues,
  onApply,
  autosave,
}: {
  getValues: () => Record<StatementKey, string> & { samples: readonly SampleContent[] };
  onApply: (parts: StatementPart[], samples: SampleContent[]) => void;
  autosave: boolean;
}) {
  // 在打开弹窗时读取当前字段，正文编辑期间无需订阅整张表单。
  const [snapshot, setSnapshot] = useState<ReturnType<typeof getValues>>();
  const [source, setSource] = useState('');
  const [choices, setChoices] = useState<Partial<Record<StatementKey | 'samples', boolean>>>({});

  const { parts, samples, error } = useMemo(() => splitStatement(source), [source]);
  const selected = parts.filter(({ field }) => choices[field] ?? !snapshot?.[field].trim());
  const replaced = selected.filter(({ field }) => snapshot?.[field].trim()).length;
  const sampleCount = snapshot?.samples.length ?? 0;
  const room = maxProblemSamples - sampleCount;
  const includeSamples =
    samples.length > 0 && samples.length <= room && (choices.samples ?? !sampleCount);
  const count = selected.length + (includeSamples ? samples.length : 0);
  const showWhitespace = samples.some(
    ({ input, output }) => /[ \t\n]/.test(input) || /[ \t\n]/.test(output),
  );
  function reset() {
    setChoices({});
    setSource('');
    setSnapshot(undefined);
  }
  return (
    <Modal
      isOpen={!!snapshot}
      onOpenChange={(next) => {
        setSnapshot(next ? getValues() : undefined);
        setChoices({});
      }}
    >
      <Button
        render={(props) => <button {...props} title={source ? '继续粘贴' : '粘贴题面'} />}
        variant="ghost"
        size="sm"
        isIconOnly
        className="@md:w-auto @md:px-3"
      >
        <ClipboardPaste aria-hidden />
        <span className="sr-only @md:not-sr-only">{source ? '继续粘贴' : '粘贴题面'}</span>
      </Button>
      <Modal.Backdrop>
        <Modal.Container size="lg">
          <Modal.Dialog className="scroll-pb-24 gap-4 overflow-y-auto max-sm:p-4 sm:max-w-3xl">
            <Modal.Header className="pr-7">
              <Modal.Heading>粘贴题面</Modal.Heading>
              <Typography type="body-sm" color="muted">
                支持 Markdown。小标题单独成行，样例输入和输出成对粘贴。
              </Typography>
            </Modal.Header>
            <FormField label="题面文本或 Markdown" compact error={error} invalid={!!error}>
              <TextArea
                ref={focusPasteInput}

                value={source}
                rows={6}
                className="max-h-[40svh] min-h-36 overflow-y-auto font-mono"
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
                  const existing = !!snapshot?.[field].trim();
                  const checked = selected.some((part) => part.field === field);
                  return (
                    <Checkbox
                      key={field}
                      isSelected={checked}
                      onChange={(next) => setChoices({ ...choices, [field]: next })}
                    >
                      <Checkbox.Content className="hover:bg-surface-secondary rounded-field grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1 p-2 text-sm font-semibold">
                        <Checkbox.Control className="row-span-2 mt-1">
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                        {sectionLabels[field]}
                        {existing && (
                          <span
                            className={
                              checked
                                ? 'text-warning-soft-foreground text-sm'
                                : 'text-muted text-sm'
                            }
                          >
                            {checked ? '将覆盖已有内容' : '保留已有内容'}
                          </span>
                        )}
                        <span className="text-muted col-start-2 col-end-4 max-h-24 overflow-auto text-sm font-normal wrap-anywhere whitespace-pre-wrap">
                          {text}
                        </span>
                      </Checkbox.Content>
                    </Checkbox>
                  );
                })}
              </fieldset>
            )}
            {samples.length > 0 && (
              <div className="grid min-w-0 gap-2">
                <Checkbox
                  isDisabled={samples.length > room}
                  isSelected={includeSamples}
                  onChange={(next) => setChoices({ ...choices, samples: next })}
                >
                  <Checkbox.Content className="gap-2 text-sm font-semibold">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    追加 {samples.length} 组样例
                  </Checkbox.Content>
                </Checkbox>
                {samples.length > room ? (
                  <p role="alert" className="text-danger-soft-foreground text-sm">
                    每题最多 {maxProblemSamples} 组，还可追加 {room} 组。
                  </p>
                ) : showWhitespace ? (
                  <Typography type="body-sm" color="muted">
                    ␣ 空格 · ⇥ 制表符 · ↵ 换行
                  </Typography>
                ) : null}
                <ol className="grid max-h-48 min-w-0 gap-2 overflow-auto">
                  {samples.map((sample, index) => (
                    <li
                      key={index}
                      className="bg-surface text-surface-foreground grid min-w-0 gap-2 rounded-lg border p-3 text-sm sm:grid-cols-2"
                    >
                      <SamplePreview label={'输入 ' + (index + 1)} text={sample.input} />
                      <SamplePreview label={'输出 ' + (index + 1)} text={sample.output} />
                      {sample.explanationMarkdown && (
                        <Typography
                          type="body-sm"
                          color="muted"
                          className="col-span-full wrap-anywhere whitespace-pre-wrap"
                        >
                          {sample.explanationMarkdown}
                        </Typography>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <Modal.Footer className="bg-overlay sticky -bottom-4 z-10 -mb-4 pt-3 pb-4 sm:-bottom-6 sm:-mb-6 sm:pt-4 sm:pb-6">
              {parts.length > 0 || (samples.length > 0 && samples.length <= room) ? (
                <span className="text-muted mr-auto text-sm max-sm:w-full">
                  {!count
                    ? '请选择要填入的内容'
                    : autosave
                      ? '填入后自动保存私有草稿'
                      : '手动保存后生效'}
                </span>
              ) : null}
              <Button variant="outline" onPress={reset} size="lg">
                取消
              </Button>
              <Button
                isDisabled={!count}
                onPress={() => {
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
            </Modal.Footer>
            <Modal.CloseTrigger aria-label="关闭" />
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

function SamplePreview({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <span className="text-muted">{label}</span>
      <code className="wrap-anywhere whitespace-pre-wrap">
        {text === ''
          ? '（空）'
          : text.replaceAll(' ', '␣').replaceAll('\t', '⇥').replaceAll('\n', '↵\n')}
      </code>
    </div>
  );
}
