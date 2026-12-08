import { FileUp } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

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
import { FormField } from '@/components/ui/field';
import { InlineNotice } from '@/components/ui/inline-notice';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Text } from '@/components/ui/typography';
import type { ProblemPackagePreview } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { newIdempotencyKey } from '@/lib/api/idempotency-key';

type ImportActions = {
  preview: (source: Blob, signal: AbortSignal) => Promise<ProblemPackagePreview>;
  restore: (source: Blob, slug: string, key: string) => Promise<void>;
};

export function ProblemPackageImportDialog(actions: ImportActions) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) setOpen(next);
      }}
    >
      <DialogTrigger render={<Button size="sm" variant="secondary" />}>
        <FileUp aria-hidden="true" />
        导入题包
      </DialogTrigger>
      {open && (
        <ImportForm {...actions} onSubmitting={setSubmitting} onComplete={() => setOpen(false)} />
      )}
    </Dialog>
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
  const validSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 128;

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
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{review ? '确认导入题目' : '导入题包'}</DialogTitle>
        <DialogDescription>
          {review
            ? '导入后将打开新题的私有工作台。'
            : '选择 Cherry OJ 题包或粘贴 JSON，先检查内容，再创建私有题目。'}
        </DialogDescription>
      </DialogHeader>
      <form
        className="grid min-w-0 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) void submit();
        }}
      >
        {review ? (
          <>
            <div className="bg-surface-subtle rounded-card grid gap-1 px-4 py-3">
              <Text className="font-heading wrap-anywhere">{review.summary.title}</Text>
              <Text size="sm" tone="muted">
                {review.summary.sampleCount} 组样例 · {review.summary.testcaseCount} 个测试点
              </Text>
              <Text size="sm" tone="muted" className="wrap-anywhere">
                {review.summary.languageIds.join('、')}
              </Text>
            </div>
            {review.summary.warnings.length > 0 && (
              <InlineNotice variant="warning" title="材料提示">
                <ul className="list-inside list-disc">
                  {review.summary.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </InlineNotice>
            )}
            <FormField
              label="新题目标识"
              description="使用小写字母、数字和连字符。同名时请另选标识。"
              required
            >
              <Input
                value={slug}
                disabled={pending}
                maxLength={128}
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => {
                  setSlug(event.target.value);
                  key.current = newIdempotencyKey();
                  setError('');
                }}
              />
            </FormField>
          </>
        ) : (
          <>
            <Tabs
              value={tab}
              onValueChange={(value) => {
                setTab(value as typeof tab);
                setError('');
              }}
            >
              <TabsList aria-label="题包来源">
                <TabsTrigger value="file" disabled={pending}>
                  本地文件
                </TabsTrigger>
                <TabsTrigger value="text" disabled={pending}>
                  粘贴 JSON
                </TabsTrigger>
              </TabsList>
              <TabsContent value="file" className="mt-3 grid gap-2">
                <label htmlFor={inputId} className="text-sm">
                  题包文件
                </label>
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
                  <Text size="xs" tone="muted" className="wrap-anywhere">
                    {file.name}
                  </Text>
                )}
              </TabsContent>
              <TabsContent value="text" className="mt-3">
                <FormField label="题包 JSON">
                  <Textarea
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
              </TabsContent>
            </Tabs>
          </>
        )}
        {error && (
          <InlineNotice
            variant="danger"
            title={review ? '导入失败' : '题包检查失败'}
            live="assertive"
          >
            {error}
          </InlineNotice>
        )}
        <DialogFooter>
          {review ? (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setReview(undefined);
                setError('');
              }}
            >
              重新选择
            </Button>
          ) : (
            <DialogClose render={<Button type="button" variant="secondary" />}>取消</DialogClose>
          )}
          <Button
            type="submit"
            loading={pending}
            loadingLabel={review ? '正在导入…' : '正在检查…'}
            disabled={review ? !validSlug : tab === 'file' ? !file?.size : !text.trim()}
          >
            {review ? '导入为私有题目' : '检查题包'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
