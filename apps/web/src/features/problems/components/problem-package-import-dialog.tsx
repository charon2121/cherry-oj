import { FileUp } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { FormField } from '@/components/form-field';
import { StatusAlert } from '@/components/status-alert';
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
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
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
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="outline" />}>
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
            <div className="bg-muted grid gap-1 rounded-xl px-4 py-3">
              <p className="min-w-0 text-sm font-semibold wrap-anywhere">{review.summary.title}</p>
              <p className="text-muted-foreground min-w-0 text-sm">
                {review.summary.sampleCount} 组样例 · {review.summary.testcaseCount} 个测试点
              </p>
              <p className="text-muted-foreground min-w-0 text-sm wrap-anywhere">
                {review.summary.languageIds.join('、')}
              </p>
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
              value={tab}
              onValueChange={(value) => {
                setTab(value as typeof tab);
                setError('');
              }}
              className="min-w-0"
            >
              <TabsList
                aria-label="题包来源"
                variant="line"
                className="h-auto w-full min-w-0 flex-wrap justify-start border-b"
              >
                <TabsTrigger value="file" disabled={pending} className="min-h-9 flex-none px-3">
                  本地文件
                </TabsTrigger>
                <TabsTrigger value="text" disabled={pending} className="min-h-9 flex-none px-3">
                  粘贴 JSON
                </TabsTrigger>
              </TabsList>
              <TabsContent value="file" className="mt-3 grid min-h-0 min-w-0 gap-2 text-sm">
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
                  <p className="text-muted-foreground min-w-0 text-xs wrap-anywhere">{file.name}</p>
                )}
              </TabsContent>
              <TabsContent value="text" className="mt-3 min-h-0 min-w-0 text-sm">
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
          <StatusAlert
            variant="danger"
            title={review ? '导入失败' : '题包检查失败'}
            live="assertive"
          >
            {error}
          </StatusAlert>
        )}
        <DialogFooter>
          {review ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setReview(undefined);
                setError('');
              }}
              size="lg"
            >
              重新选择
            </Button>
          ) : (
            <DialogClose render={<Button type="button" variant="outline" size="lg" />}>
              取消
            </DialogClose>
          )}
          <Button
            type="submit"
            loading={pending}
            loadingLabel={review ? '正在导入…' : '正在检查…'}
            disabled={review ? !validSlug : tab === 'file' ? !file?.size : !text.trim()}
            size="lg"
          >
            {review ? '导入为私有题目' : '检查题包'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
