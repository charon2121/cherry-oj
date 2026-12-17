import { Button, Modal, Tooltip, Typography } from '@heroui/react';
import { ArrowDown, ArrowUp, CircleCheck, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { createCodeDiff } from '@/components/editors/code-diff-runtime';
import { editorSyntax } from '@/features/languages/language';
import type { SubmissionData } from '@/generated/api';
import { useTheme } from '@/lib/theme';

import type { HistoryLoad } from './submission-history-panel';
import { formatSubmissionTime, SubmissionVerdict } from './submission-result';

export function HistoryIdentity({
  result,
  language,
}: {
  result: SubmissionData;
  language: string;
}) {
  return (
    <div className="text-muted flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
      {result.status === 'DONE' ? <SubmissionVerdict compact value={result} /> : null}
      <span className="wrap-anywhere">{language}</span>
      <time dateTime={result.createdAt}>{formatSubmissionTime(result.createdAt)}</time>
      <span className="font-mono" title={result.id}>
        #{result.id.slice(-8)}
      </span>
    </div>
  );
}

type HistoryDiffProps = {
  value: HistoryLoad | null;
  draft: string;
  language: string;
  onClose: () => void;
};

export function HistoryDiff({ value, draft, language, onClose }: HistoryDiffProps) {
  const identical = value?.source.source === draft;
  return (
    <Modal.Backdrop
      isOpen={value !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Container size={identical ? 'md' : 'cover'} placement="center">
        <Modal.Dialog className={identical ? '' : 'p-3 sm:p-5'}>
          <Modal.CloseTrigger aria-label="关闭" />
          <Modal.Header className="gap-1 pe-9">
            <Modal.Heading>代码对比</Modal.Heading>
            {value ? <HistoryIdentity result={value.result} language={language} /> : null}
          </Modal.Header>
          {value &&
            (identical ? (
              <Modal.Body>
                <Typography
                  type="body-sm"
                  role="status"
                  className="text-overlay-foreground mt-2 flex items-center gap-2"
                >
                  <CircleCheck className="text-success-soft-foreground size-4" aria-hidden />
                  历史代码与当前草稿完全相同。
                </Typography>
              </Modal.Body>
            ) : (
              <DiffView
                original={value.source.source}
                draft={draft}
                languageId={value.source.languageId}
              />
            ))}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

function DiffView({
  original,
  draft,
  languageId,
}: {
  original: string;
  draft: string;
  languageId: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ReturnType<typeof createCodeDiff> | undefined>(undefined);
  const { colorScheme, palette } = useTheme();
  const [count, setCount] = useState<number | 'loading' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let active = true;
    void import('@/components/editors/code-diff-runtime')
      .then(({ createCodeDiff }) => {
        if (!active) return;
        view.current = createCodeDiff(node, {
          original,
          modified: draft,
          syntax: editorSyntax(languageId),
          colorScheme,
          onChangeCount: setCount,
        });
      })
      .catch(() => {
        if (active) setCount('error');
      });
    return () => {
      active = false;
      view.current?.dispose();
      view.current = undefined;
    };
  }, [attempt, original, draft, languageId, colorScheme, palette]);

  return (
    <>
      <div className="flex min-h-12 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2">
        <div className="text-muted mr-auto text-sm tabular-nums" role="status">
          {count === 'loading'
            ? '正在对比…'
            : count === 'error'
              ? null
              : count === 0
                ? '未检测到行内差异，请检查换行符。'
                : `${count} 处差异`}
        </div>
        {typeof count === 'number' && count > 0 ? (
          <div className="flex items-center gap-1">
            <Tooltip delay={500} closeDelay={0}>
              <Button
                size="sm"
                variant="ghost"
                isIconOnly
                aria-label="上一处差异"
                onPress={() => view.current?.goToDiff('previous')}
              >
                <ArrowUp aria-hidden />
              </Button>
              <Tooltip.Content>上一处差异</Tooltip.Content>
            </Tooltip>
            <Tooltip delay={500} closeDelay={0}>
              <Button
                size="sm"
                variant="ghost"
                isIconOnly
                aria-label="下一处差异"
                onPress={() => view.current?.goToDiff('next')}
              >
                <ArrowDown aria-hidden />
              </Button>
              <Tooltip.Content>下一处差异</Tooltip.Content>
            </Tooltip>
          </div>
        ) : null}
      </div>
      <div className="border-separator bg-surface text-surface-foreground flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border">
        <div className="bg-surface-secondary text-surface-secondary-foreground border-separator grid grid-cols-2 border-b text-sm">
          <span className="flex items-center gap-2 px-3 py-2">
            <Minus aria-hidden className="text-danger-soft-foreground size-4" />
            历史代码
          </span>
          <span className="flex items-center gap-2 px-3 py-2">
            <Plus aria-hidden className="text-success-soft-foreground size-4" />
            当前草稿
          </span>
        </div>
        {count === 'error' ? (
          <div className="flex flex-1 flex-wrap items-center justify-center gap-3 p-4">
            <Typography type="body-sm" role="alert">
              对比视图加载失败，草稿未更改。
            </Typography>
            <Button
              size="sm"
              variant="outline"
              onPress={() => {
                setCount('loading');
                setAttempt((value) => value + 1);
              }}
            >
              重试对比
            </Button>
          </div>
        ) : null}
        <div
          ref={host}
          className="focus-within:outline-focus relative min-h-0 min-w-0 flex-1 focus-within:outline-2 focus-within:-outline-offset-2"
        />
      </div>
    </>
  );
}
