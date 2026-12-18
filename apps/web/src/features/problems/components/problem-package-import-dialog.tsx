import {
  Button,
  Form,
  Input,
  Label,
  Modal,
  Spinner,
  Tabs,
  TextArea,
  Typography,
} from '@heroui/react';
import { FileUp } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { FormField } from '@/components/form-field';
import { StatusAlert } from '@/components/status-alert';
import type { ProblemPackagePreview } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { newIdempotencyKey } from '@/lib/api/idempotency-key';

import { validProblemSlug } from '../lib/problem-identity';
import { ProblemSlugField } from './problem-slug-field';

type ImportActions = {
  preview: (source: Blob, signal: AbortSignal) => Promise<ProblemPackagePreview>;
  restore: (source: Blob, slug: string, key: string) => Promise<void>;
};

export function ProblemPackageImportDialog(actions: ImportActions) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  return (
    <Modal
      isOpen={open}
      onOpenChange={(next) => {
        if (!submitting) setOpen(next);
      }}
    >
      <Button
        variant="outline"
        isIconOnly
        className="sm:w-auto sm:px-4"
        render={(props) => <button {...props} title="导入题包" />}
      >
        <FileUp aria-hidden="true" />
        <span className="max-sm:sr-only">导入题包</span>
      </Button>
      {open && (
        <ImportForm {...actions} onSubmitting={setSubmitting} onComplete={() => setOpen(false)} />
      )}
    </Modal>
  );
}

function ImportForm({
  preview,
  restore,
  onSubmitting,
  onComplete,
}: ImportActions & {
  onSubmitting: (value: boolean) => void;
  onComplete: () => void;
}) {
  const [tab, setTab] = useState<'file' | 'text'>('file');
  const [file, setFile] = useState<File>();
  const [text, setText] = useState('');
  const [review, setReview] = useState<{ source: Blob; summary: ProblemPackagePreview }>();
  const [slug, setSlug] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const key = useRef('');
  const activePreview = useRef<AbortController | undefined>(undefined);
  const inputId = useId();
  useEffect(() => () => activePreview.current?.abort(), []);
  const validSlug = validProblemSlug(slug);

  async function submit() {
    setError('');
    setPending(true);
    try {
      if (review) {
        onSubmitting(true);
        await restore(review.source, slug, key.current);
        onComplete();
      } else {
        const source = tab === 'file' ? file : new Blob([text], { type: 'application/json' });
        if (!source?.size) return;
        const controller = new AbortController();
        activePreview.current = controller;
        const summary = await preview(source, controller.signal);
        if (controller.signal.aborted) return;
        setReview({ source, summary });
        setSlug(summary.slug);
        key.current = newIdempotencyKey();
      }
    } catch (failure) {
      if (!activePreview.current?.signal.aborted)
        setError(apiErrorMessage(failure, '请稍后重试。'));
    } finally {
      setPending(false);
      if (review) onSubmitting(false);
    }
  }

  return (
    <Modal.Backdrop>
      <Modal.Container size="lg">
        <Modal.Dialog className="gap-4 overflow-y-auto max-sm:p-4">
          <Modal.CloseTrigger aria-label="关闭" />
          <Modal.Header className="pr-7">
            <Modal.Heading>{review ? '确认导入题目' : '导入题包'}</Modal.Heading>
            <Typography type="body-sm" color="muted">
              {review
                ? '导入后将打开新题的私有工作台。'
                : '选择 Cherry OJ 题包或粘贴 JSON，先检查内容，再创建私有题目。'}
            </Typography>
          </Modal.Header>
          <Form
            validationBehavior="aria"
            className="grid min-w-0 gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!pending) void submit();
            }}
          >
            {review ? (
              <>
                <div className="bg-surface-secondary grid gap-1 rounded-xl px-4 py-3">
                  <Typography type="body-sm" weight="semibold" className="min-w-0 wrap-anywhere">
                    {review.summary.title}
                  </Typography>
                  <Typography type="body-sm" color="muted" className="min-w-0">
                    {review.summary.sampleCount} 组样例 · {review.summary.testcaseCount} 个测试点
                  </Typography>
                  <Typography type="body-sm" color="muted" className="min-w-0 wrap-anywhere">
                    {review.summary.languageIds.join('、')}
                  </Typography>
                </div>
                {review.summary.warnings.length > 0 && (
                  <StatusAlert variant="warning" title="材料提示">
                    <ul className="list-inside list-disc">
                      {review.summary.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </StatusAlert>
                )}
                <ProblemSlugField
                  label="新题目标识"
                  value={slug}
                  disabled={pending}
                  getTitle={() => review.summary.title}
                  onChange={(value) => {
                    setSlug(value);
                    key.current = newIdempotencyKey();
                    setError('');
                  }}
                />
              </>
            ) : (
              <>
                <Tabs
                  variant="secondary"
                  selectedKey={tab}
                  onSelectionChange={(value) => {
                    setTab(value as typeof tab);
                    setError('');
                  }}
                  className="min-w-0"
                >
                  <Tabs.ListContainer className="max-w-full shrink-0">
                    <Tabs.List aria-label="题包来源">
                      <Tabs.Tab id="file" isDisabled={pending} className="w-auto">
                        本地文件
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="text" isDisabled={pending} className="w-auto">
                        粘贴 JSON
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                  <Tabs.Panel id="file" className="mt-0 grid min-h-0 min-w-0 gap-2 p-0 text-sm">
                    <Label htmlFor={inputId} isDisabled={pending}>
                      题包文件
                    </Label>
                    <Input
                      id={inputId}
                      type="file"
                      accept=".json,application/json"
                      disabled={pending}
                      onChange={(event) => {
                        setFile(event.target.files?.[0]);
                        setError('');
                      }}
                    />
                    {file && (
                      <Typography type="body-xs" color="muted" className="min-w-0 wrap-anywhere">
                        {file.name}
                      </Typography>
                    )}
                  </Tabs.Panel>
                  <Tabs.Panel id="text" className="mt-0 min-h-0 min-w-0 p-0 text-sm">
                    <FormField label="题包 JSON">
                      <TextArea
                        value={text}
                        rows={7}
                        disabled={pending}
                        className="font-mono"
                        spellCheck={false}
                        onChange={(event) => {
                          setText(event.target.value);
                          setError('');
                        }}
                      />
                    </FormField>
                  </Tabs.Panel>
                </Tabs>
              </>
            )}
            {error && (
              <StatusAlert
                variant="danger"
                title={review ? '导入失败' : '题包检查失败'}
                live="assertive"
              >
                {error}
              </StatusAlert>
            )}
            <Modal.Footer>
              {review ? (
                <Button
                  type="button"
                  variant="outline"
                  isDisabled={pending}
                  onPress={() => {
                    setReview(undefined);
                    setError('');
                  }}
                  size="lg"
                >
                  重新选择
                </Button>
              ) : (
                <Button slot="close" type="button" variant="outline" size="lg">
                  取消
                </Button>
              )}
              <Button
                type="submit"
                isPending={pending}
                isDisabled={review ? !validSlug : tab === 'file' ? !file?.size : !text.trim()}
                size="lg"
              >
                {pending && (
                  <Spinner
                    size="sm"
                    color="current"
                    aria-label={review ? '正在导入…' : '正在检查…'}
                  />
                )}
                {review ? '导入为私有题目' : '检查题包'}
              </Button>
            </Modal.Footer>
          </Form>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
