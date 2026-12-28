import { Button, ListBox, Spinner } from '@heroui/react';
import { FileInput, FileOutput } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';

import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import type { useAuthoringCandidate } from '../hooks/use-authoring-candidate';
import { utf8Size } from '../lib/test-data-draft';
import { formatBytes } from './problem-workbench-dialogs';

export function CandidateFile({
  name,
  content,
  output = false,
}: {
  name: string;
  content: string;
  output?: boolean;
}) {
  const Icon = output ? FileOutput : FileInput;
  return (
    <section className="grid min-w-0 content-start gap-1" aria-label={name}>
      <h4 className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden className="text-muted size-4 shrink-0" />
        <span className="truncate font-mono" title={name}>
          {name}
        </span>
        <span className="text-muted ml-auto shrink-0 text-xs tabular-nums">
          {formatBytes(utf8Size(content))}
        </span>
      </h4>
      <pre
        className="bg-surface-secondary max-h-40 min-h-14 max-w-full scrollbar-thin overflow-auto rounded-lg p-3 font-mono text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap @xl:max-h-56"
        aria-label={name + ' 原文'}
      >
        {content || <span className="text-muted font-sans">空文件</span>}
      </pre>
    </section>
  );
}

export function ProblemCandidateFiles({
  preview,
  onRefresh,
}: {
  preview: ReturnType<typeof useAuthoringCandidate>;
  onRefresh: () => void;
}) {
  const { names, ordinal, pair, error, retry, select } = preview;
  const expired = error instanceof ApiError && error.status === 409;
  const name = pair?.names[ordinal - 1];
  const showPoints = names && !expired;
  const points = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = points.current;
    if (!showPoints || !list) return;
    // 分栏切换会改变列表高度。仅在尺寸变化时校正列表，避免打断手动浏览或滚动外层工作台。
    const observer = new ResizeObserver(() => {
      const selected = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!selected) return;
      const top = selected.offsetTop;
      const bottom = top + selected.offsetHeight;
      if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - (list.clientHeight - selected.offsetHeight) / 2;
      }
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [showPoints]);
  return (
    <section aria-label="候选测试数据" className="@container grid min-w-0 gap-2">
      <div className="grid min-w-0 grid-cols-1 items-start gap-3 @xl:grid-cols-[minmax(8rem,24%)_minmax(0,1fr)]">
        {showPoints && (
          <ListBox
            ref={points}
            aria-label="候选测试点"
            className="border-border relative max-h-32 min-w-0 scrollbar-thin overflow-auto rounded-lg border p-1 @xl:max-h-72"
            selectionMode="single"
            selectionBehavior="replace"
            disallowEmptySelection
            selectedKeys={new Set([ordinal])}
            onSelectionChange={(keys) => {
              if (keys !== 'all') select(Number([...keys][0]));
            }}
          >
            {names.map((label, i) => (
              <ListBox.Item
                key={label}
                id={i + 1}
                textValue={label}
                className="data-[selected=true]:bg-accent-soft data-[selected=true]:text-accent-soft-foreground min-w-0 gap-2"
              >
                <span aria-hidden className="text-muted text-xs tabular-nums">
                  #{i + 1}
                </span>
                <span className="truncate font-mono" title={label}>
                  {label}
                </span>
                <ListBox.ItemIndicator className="ml-auto shrink-0" />
              </ListBox.Item>
            ))}
          </ListBox>
        )}
        {error ? (
          <div role="alert" className="col-end-[-1] grid min-w-0 justify-items-start gap-2">
            <span className="text-danger-soft-foreground wrap-anywhere">
              {apiErrorMessage(error, '无法读取候选测试点。')}
            </span>
            <Button
              variant="outline"
              size="sm"
              onPress={() => (expired ? onRefresh() : void retry())}
            >
              {expired ? '重新核对数据' : '重新读取候选'}
            </Button>
          </div>
        ) : pair && name ? (
          <div key={ordinal} className="grid min-w-0 grid-cols-1 gap-3 @3xl:grid-cols-2">
            <CandidateFile name={name + '.in'} content={pair.input} />
            <CandidateFile name={name + '.out'} content={pair.output} output />
          </div>
        ) : (
          <p role="status" className="text-muted flex min-h-20 items-center justify-center gap-2">
            <Spinner size="sm" color="current" /> 正在读取第 {ordinal} 组…
          </p>
        )}
      </div>
    </section>
  );
}
