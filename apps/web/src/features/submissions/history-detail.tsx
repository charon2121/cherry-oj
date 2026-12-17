import { Button, buttonVariants, Tooltip, Typography } from '@heroui/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';

import { RequestState } from '@/components/request-state';
import { languageName } from '@/features/languages/language';
import { listProblems, problemKeys } from '@/features/problems/api/problems-api';
import type { SubmissionData, SubmissionSourceData } from '@/generated/api';

import { HistoryCode } from './history-code';
import {
  getHistorySource,
  historyKeys,
  isPrivateAccessError,
  type listProblemSubmissions,
  withHistoryIdentity,
} from './submission-history-api';
import type { HistoryEditor } from './submission-history-panel';
import { SubmissionResult } from './submission-result';
import { getSubmission } from './submissions-api';

function ProblemLink({ record }: { record: SubmissionData }) {
  const lookup = { problemId: record.problemId, sort: 'UPDATED_DESC' as const, size: 1 };
  const current = useQuery({
    queryKey: problemKeys.publicList(lookup),
    queryFn: ({ signal }) => listProblems(lookup, signal),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  if (current.isPending || (!current.isFetchedAfterMount && current.isFetching)) return null;
  if (current.isError)
    return (
      <Button size="sm" variant="outline" onPress={() => void current.refetch()}>
        重试查询题目
      </Button>
    );
  const item = current.data.items.find((p) => p.problemId === record.problemId);
  if (!item) return <span className="text-muted text-sm">题目当前不可访问</span>;
  return (
    <Link
      to="/problems/$slug"
      params={{ slug: item.slug }}
      search={{ tab: 'submissions', historySubmissionId: record.id }}
      className={buttonVariants({ variant: 'outline', size: 'sm', className: 'max-w-full' })}
    >
      <span className="truncate">
        {item.title === record.problemTitle ? '在题目中打开' : '打开当前题目「' + item.title + '」'}
      </span>
      <ExternalLink aria-hidden />
    </Link>
  );
}

function SourceActions({
  editor,
  code,
  record,
  userId,
}: {
  editor: HistoryEditor | undefined;
  code: SubmissionSourceData;
  record: SubmissionData | undefined;
  userId: string;
}) {
  if (!editor) return <HistoryCode code={code} />;
  const target = editor.readyLanguages.find((item) => item.id === code.languageId);
  const active = editor.canLoad && !!target && record?.languageId === code.languageId;
  const switchTo = active && target.id !== editor.activeLanguageId ? target : undefined;
  let hint: string | undefined;
  if (!editor.canLoad) hint = '当前题目或作答语言暂不可编辑。';
  else if (!target)
    hint = languageName(editor.problem, code.languageId) + ' 暂不可作答，可以复制历史代码。';
  else if (record && record.languageId !== code.languageId)
    hint = '历史代码与提交语言不一致，请重新打开这条记录。';
  const load = record && active ? { userId, source: code, result: record } : undefined;
  return (
    <HistoryCode
      code={code}
      codeMode={editor.problem.codeMode}
      hint={hint}
      isDisabled={!active}
      switchTo={switchTo}
      onCompare={load && !switchTo ? () => editor.onCompare(load) : undefined}
      onLoad={() => {
        if (switchTo) editor.onSelectLanguage(switchTo.id);
        else if (load) editor.onLoad(load);
      }}
    />
  );
}

export function HistoryDetail({
  userId,
  editor,
  id,
  backLabel,
  onBack,
  onPrevious,
  onNext,
  moving,
  error,
  fromRow,
  listed,
}: {
  userId: string;
  editor: HistoryEditor | undefined;
  id: string;
  backLabel: string;
  onBack: () => void;
  onPrevious: (() => void) | undefined;
  onNext: (() => void) | undefined;
  moving: boolean;
  error: string;
  fromRow: boolean;
  listed: boolean;
}) {
  const client = useQueryClient();
  const back = useRef<HTMLButtonElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const problemId = editor?.problem.problemId;
  const key = historyKeys.all(userId, problemId);
  const result = useQuery({
    queryKey: [...key, 'result', id],
    queryFn: ({ signal }) =>
      withHistoryIdentity(client, userId, async () => {
        const value = await getSubmission(id, signal);
        if (value.id !== id || (problemId !== undefined && value.problemId !== problemId))
          throw new Error('该提交不属于当前题目。');
        return value;
      }),
    gcTime: 0,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === 'DONE' || query.state.error ? false : 2000,
  });
  const sourceProblemId = problemId ?? result.data?.problemId;
  const source = useQuery({
    queryKey: [...key, 'source', id],
    enabled: !!sourceProblemId && !isPrivateAccessError(result.error),
    queryFn: ({ signal }) =>
      withHistoryIdentity(client, userId, () => {
        if (!sourceProblemId) throw new Error('提交信息不完整。');
        return getHistorySource(userId, sourceProblemId, id, signal);
      }),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const denied = isPrivateAccessError(source.error) || isPrivateAccessError(result.error);
  const dismiss = editor?.onAccessLost;
  useLayoutEffect(() => {
    if (denied) dismiss?.();
  }, [denied, dismiss]);
  // 单条结果接口只识别 Cookie。直达记录须等待列表或源码接口核实当前账号。
  const record = !denied && (listed || source.data) ? result.data : undefined;
  const code = denied ? undefined : source.data;
  useEffect(() => {
    if (record?.status !== 'DONE') return;
    // 打开详情时列表暂停轮询，返回前同步已完成的判题，保留列表顺序和滚动位置。
    client.setQueriesData<Awaited<ReturnType<typeof listProblemSubmissions>>>(
      { queryKey: [...historyKeys.all(userId, problemId), 'list'] },
      (page) => {
        if (!page?.items.some((item) => item.id === record.id && item.status !== 'DONE'))
          return undefined;
        return {
          ...page,
          items: page.items.map((item) => (item.id === record.id ? record : item)),
        };
      },
    );
  }, [client, userId, problemId, record]);
  useLayoutEffect(() => {
    if (fromRow) back.current?.focus({ preventScroll: true });
  }, [fromRow]);
  useLayoutEffect(() => {
    viewport.current?.scrollTo(0, 0);
  }, [id]);
  return (
    <section aria-label="历史提交详情" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="border-separator flex flex-wrap items-center justify-between gap-1 border-b px-2 py-2">
        <Button variant="ghost" size="sm" ref={back} onPress={onBack}>
          <ArrowLeft aria-hidden />
          {backLabel}
        </Button>
        {(onPrevious || onNext || moving) && (
          <div className="flex items-center gap-1">
            <Tooltip delay={350}>
              <Button
                size="sm"
                variant="ghost"
                aria-label="上一条"
                isIconOnly
                isDisabled={!onPrevious}
                aria-disabled={moving || !onPrevious}
                onPress={() => {
                  if (!moving) onPrevious?.();
                }}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <Tooltip.Content>上一条</Tooltip.Content>
            </Tooltip>
            <Tooltip delay={350}>
              <Button
                size="sm"
                variant="ghost"
                aria-label="下一条"
                isIconOnly
                isDisabled={!onNext}
                aria-disabled={moving || !onNext}
                onPress={() => {
                  if (!moving) onNext?.();
                }}
              >
                <ChevronRight aria-hidden />
              </Button>
              <Tooltip.Content>下一条</Tooltip.Content>
            </Tooltip>
          </div>
        )}
      </div>
      <div ref={viewport} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="grid min-w-0 grid-cols-1 gap-4 px-3 py-4 sm:px-4">
          {error && (
            <span role="alert" className="text-danger-soft-foreground text-sm">
              {error}
            </span>
          )}
          {result.isPending && (
            <RequestState variant="loading" title="正在读取结果…" progressLabel="正在读取结果">
              {null}
            </RequestState>
          )}
          {record && (
            <>
              {!editor && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <Typography type="h4" className="min-w-0 wrap-anywhere">
                    {record.problemTitle}
                  </Typography>
                  <ProblemLink record={record} />
                </div>
              )}
              <SubmissionResult
                historical
                value={record}
                language={
                  editor ? languageName(editor.problem, record.languageId) : record.languageId
                }
              />
            </>
          )}
          {result.isError && (
            <RequestState
              variant="error"
              live="assertive"
              title={result.error.message}
              action={
                <Button size="sm" variant="outline" onPress={() => void result.refetch()}>
                  重试结果
                </Button>
              }
            >
              {null}
            </RequestState>
          )}
          {sourceProblemId && source.isPending && !denied && (
            <RequestState
              variant="loading"
              title="正在读取历史代码…"
              progressLabel="正在读取历史代码"
            >
              {null}
            </RequestState>
          )}
          {source.isError && (
            <RequestState
              variant="error"
              live="assertive"
              title={source.error.message}
              action={
                <Button size="sm" variant="outline" onPress={() => void source.refetch()}>
                  重试代码
                </Button>
              }
            >
              {null}
            </RequestState>
          )}
          {code && (
            <SourceActions
              key={id}
              code={code}
              editor={editor}
              record={result.isError ? undefined : record}
              userId={userId}
            />
          )}
        </div>
      </div>
    </section>
  );
}
