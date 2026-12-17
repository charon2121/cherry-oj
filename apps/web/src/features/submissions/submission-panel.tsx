import { Button, cn, Tooltip, Typography } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { FileCode2, LoaderCircle, Play, Upload } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { languageName, problemLanguage } from '@/features/languages/language';
import type { ProblemDetail, SubmissionData } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { modKey, useModEnter } from '@/lib/use-mod-enter';
import { verdictLabels } from '@/lib/verdict-labels';

import {
  loadRecovery,
  newSubmissionKey,
  recoveryKey,
  type SubmissionRecovery,
} from './submission-recovery';
import { createSubmission, findSubmission, getSubmission } from './submissions-api';

const submissionTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function SubmissionPanel({
  userId,
  problem,
  resultLanguages = problem.allowedLanguages,
  source,
  disabled,
  runControl,
  renderResults,
  onSubmissionStart,
  onOpenHistory,
  className,
}: {
  userId: string;
  problem: ProblemDetail;
  resultLanguages?: ProblemDetail['allowedLanguages'];
  source: string;
  disabled: boolean;
  runControl?: ReactNode;
  /** 自己排版结果区；actions 是运行与提交按钮，放在哪一行由调用方决定。 */
  renderResults?: (results: ReactNode, actions: ReactNode) => ReactNode;
  onSubmissionStart?: () => void;
  onOpenHistory?: (id: string) => void;
  /** 自己排版结果区时，外层容器的样式。 */
  className?: string | undefined;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate({ from: '/problems/$slug' });
  const search = useSearch({ from: '/_site/problems/$slug' });
  const selectedLanguage = problemLanguage(problem);
  if (!selectedLanguage) throw new Error('提交需要选择语言。');
  const storageKey = recoveryKey(userId, problem.problemId, selectedLanguage.id);
  const [initial] = useState(() => {
    try {
      return { recovery: loadRecovery(storageKey), error: '' };
    } catch {
      return {
        recovery: undefined,
        error: '无法读取本机提交恢复记录。请保留代码，恢复浏览器存储后重试。',
      };
    }
  });
  const [recovery, setRecovery] = useState(initial.recovery);
  const [notice, setNotice] = useState(initial.error);
  const locked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const id = search.submissionId ?? recovery?.submissionId;
  const requestKey = recovery?.key;
  const submit = useMutation({
    mutationFn: (value: SubmissionRecovery) => createSubmission(value.key, value.body, userId),
    retry: false,
    onSuccess: (value, original) => {
      if (!alive.current) return;
      void queryClient.invalidateQueries({
        queryKey: ['submission-history', userId, problem.problemId],
      });
      try {
        save({ ...original, submissionId: value.id });
      } catch {
        setNotice('已受理。恢复记录未保存到本机，请保留当前页面链接。');
      }
      void navigate({
        search: (previous) => ({ ...previous, submissionId: value.id }),
        replace: true,
      });
    },
    onError: (error) => {
      if (!alive.current) return;
      if (error instanceof ApiError && [400, 403, 404, 413, 422].includes(error.status ?? 0)) {
        try {
          localStorage.removeItem(storageKey);
          setRecovery(undefined);
        } catch {
          /* Keep the original request available when storage is unavailable. */
        }
      }
      const detail = error instanceof Error ? error.message : '提交请求未完成。';
      setNotice(
        error instanceof ApiError && error.requestId
          ? `${detail} 查询编号：${error.requestId}`
          : detail,
      );
    },
    onSettled: () => {
      locked.current = false;
    },
  });
  const result = useQuery({
    queryKey: ['submission', userId, problem.problemId, id ?? requestKey],
    enabled: !disabled && !submit.isPending && Boolean(id || requestKey),
    queryFn: async ({ signal }) => {
      const value = id
        ? await getSubmission(id, signal)
        : await findSubmission(requestKey ?? '', signal);
      if ((id && value.id !== id) || value.problemId !== problem.problemId)
        throw new Error('该提交不属于当前题目，请打开对应题目查看。');
      return value;
    },
    retry: false,
    gcTime: 0,
    refetchInterval: (query) => {
      if (query.state.data?.status === 'DONE') return false;
      if (
        query.state.error instanceof ApiError &&
        [401, 403, 404].includes(query.state.error.status ?? 0)
      )
        return false;
      return Math.min(15_000, 2000 * 2 ** Math.min(query.state.fetchFailureCount, 3));
    },
  });
  const shown = result.data;
  useEffect(() => {
    if (!shown || search.submissionId === shown.id) return;
    void navigate({
      search: (previous) => ({ ...previous, submissionId: shown.id }),
      replace: true,
    });
  }, [shown, search.submissionId, navigate]);
  function save(value: SubmissionRecovery) {
    // Persist the original payload before sending: retries must never read the edited source.
    localStorage.setItem(storageKey, JSON.stringify(value));
    setRecovery(value);
  }
  const unknown = Boolean(recovery && !shown && !recovery.submissionId);
  // 结果未知的请求，按它的幂等键查询得到 404：服务端没有受理过它。这时不再锁住提交——
  // 代码没改就用原来的幂等键重发（服务端按键去重，原请求即便迟到也不会重复受理），改了就提交新代码。
  const notAccepted =
    unknown && !submit.isPending && result.error instanceof ApiError && result.error.status === 404;
  const busy = submit.isPending || (shown !== undefined && shown.status !== 'DONE');
  const invalidSource = !source.trim() || new TextEncoder().encode(source).length > 262144;
  function send(original?: SubmissionRecovery) {
    const language = problemLanguage(problem);
    if (locked.current || disabled || !language) return;
    if (!original && notAccepted && recovery) {
      if (recovery.body.source === source) {
        send(recovery);
        return;
      }
      try {
        localStorage.removeItem(storageKey);
      } catch {
        /* 新请求会覆盖这条记录。 */
      }
    }
    locked.current = true;
    const next = original ?? {
      key: newSubmissionKey(),
      body: {
        problemId: problem.problemId,
        languageId: language.id,
        source,
      },
    };
    try {
      save(next);
    } catch {
      locked.current = false;
      setNotice('无法保存提交恢复记录，尚未发送。请恢复浏览器存储后重试。');
      return;
    }
    setNotice('');
    void navigate({
      search: (previous) => ({ ...previous, submissionId: undefined }),
      replace: true,
    });
    onSubmissionStart?.();
    submit.mutate(next);
  }
  const queryError =
    result.error instanceof ApiError && result.error.status === 404
      ? id
        ? '提交不存在或不属于当前账号。'
        : '上次提交没有被服务端受理（可能是网络中断），可以直接重新提交。'
      : result.error instanceof Error
        ? result.error.message
        : null;
  const idle = !shown && !id && !requestKey && !notice && !submit.isPending && !disabled;
  // 链接可能指向别次提交。只有与本机冻结请求完全对应，才能判断编辑器是否又改过。
  const original =
    shown &&
    recovery?.submissionId === shown.id &&
    recovery.body.problemId === shown.problemId &&
    recovery.body.languageId === shown.languageId
      ? recovery.body.source
      : undefined;
  const difference =
    shown && selectedLanguage.id !== shown.languageId
      ? '当前作答语言与本次提交不同'
      : original !== undefined && source !== original
        ? '代码已修改，当前版本尚未提交'
        : undefined;
  const results = (
    <>
      <div
        id="submission-notice"
        className="text-default-foreground space-y-2 text-xs"
        role="status"
        aria-live="polite"
      >
        {disabled ? (
          <Typography type="body-sm">登录状态暂时无法确认，提交与查询已暂停。</Typography>
        ) : null}
        {invalidSource ? (
          <Typography type="body-sm">请输入非空源码，最多 256 KiB。</Typography>
        ) : null}
        {notice ? (
          <Typography type="body-sm" className="break-words">
            {notice}
          </Typography>
        ) : null}
        {queryError && !submit.isPending ? (
          <Typography type="body-sm" className="break-words">
            {queryError}
          </Typography>
        ) : null}
        {!shown && (id || requestKey) && result.isFetching ? (
          <Typography type="body-sm">正在确认提交结果…</Typography>
        ) : null}
        {shown && !disabled && !submit.isPending ? (
          <SubmissionResult
            value={shown}
            language={languageName({ allowedLanguages: resultLanguages }, shown.languageId)}
          />
        ) : null}
      </div>
      {shown && !disabled && !submit.isPending && onOpenHistory ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {difference ? (
            <span className="text-warning-soft-foreground text-sm">{difference}</span>
          ) : null}
          <Button size="sm" variant="secondary" onPress={() => onOpenHistory(shown.id)}>
            <FileCode2 aria-hidden="true" />
            查看提交代码
          </Button>
        </div>
      ) : null}
      {idle && !invalidSource ? (
        <Typography type="body-sm" color="muted">
          暂无提交结果
        </Typography>
      ) : null}
      {(unknown || result.isError) && !disabled && !submit.isPending ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            isDisabled={result.isFetching || submit.isPending}
            onPress={() => void result.refetch()}
          >
            确认原请求结果
          </Button>
          {unknown &&
          result.error instanceof ApiError &&
          result.error.status === 404 &&
          recovery ? (
            <Button variant="outline" isDisabled={submit.isPending} onPress={() => send(recovery)}>
              用原代码重试同一次提交
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
  const submitDisabled =
    disabled || busy || (unknown && !notAccepted) || invalidSource || Boolean(initial.error);
  // ⌘/Ctrl + Shift + Enter 提交：比运行多按一个 Shift，提交会留下记录，不该误触。
  useModEnter(true, () => {
    if (!submitDisabled) send();
  });
  const actions = (
    <>
      {runControl ?? (
        <Button variant="outline" size="sm" isDisabled aria-describedby="run-unavailable">
          <Play aria-hidden="true" />
          运行
        </Button>
      )}
      <Tooltip delay={500} closeDelay={0}>
        <Button
          size="sm"
          className="@max-sm/console:[&_svg]:hidden"
          isDisabled={submitDisabled}
          onPress={() => send()}
          aria-label={submit.isPending ? '正在提交…' : '提交'}
          isPending={submit.isPending}
          aria-describedby="submission-notice"
          aria-keyshortcuts="Meta+Shift+Enter Control+Shift+Enter"
        >
          {submit.isPending ? (
            <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : (
            <Upload aria-hidden="true" />
          )}
          提交
        </Button>
        <Tooltip.Content>{`正式提交，计入提交记录（${modKey} Shift Enter）`}</Tooltip.Content>
      </Tooltip>
    </>
  );
  if (renderResults) {
    return (
      <div className={cn('max-h-1/2 shrink-0 overflow-y-auto px-4 py-2', className)}>
        {renderResults(results, actions)}
      </div>
    );
  }
  return (
    <div className="max-h-1/2 shrink-0 space-y-3 overflow-y-auto px-4 py-3">
      <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>
      {!runControl ? (
        <Typography type="body-xs" color="muted" id="run-unavailable">
          自定义运行暂未开放。
        </Typography>
      ) : null}
      {results}
    </div>
  );
}

export function SubmissionResult({ value, language }: { value: SubmissionData; language: string }) {
  const finished = value.status === 'DONE';
  const accepted = finished && value.verdict === 'AC';
  return (
    <section aria-label="本次提交结果" className="space-y-2">
      {/* 判定同时展示缩写与中文名称，并配形状点与有序生命周期阶段，不只靠颜色传达。 */}
      <div className="bg-surface-secondary flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2">
        <Typography
          type="body-sm"
          weight="semibold"
          className={cn(
            'flex min-w-0 items-center gap-2',
            !finished
              ? 'text-default-foreground'
              : accepted
                ? 'text-success-soft-foreground'
                : 'text-danger-soft-foreground',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0',
              !finished
                ? 'border-warning rounded-full border bg-transparent'
                : accepted
                  ? 'bg-success rounded-full'
                  : 'bg-danger rounded-xs',
            )}
          />
          {finished && value.verdict
            ? `${value.verdict} · ${verdictLabels[value.verdict]}`
            : value.status === 'JUDGING'
              ? value.executedTestcaseCount !== undefined && value.testcaseCount !== undefined
                ? `正在判题 ${value.executedTestcaseCount} / ${value.testcaseCount}`
                : '正在判题'
              : '等待判题'}
        </Typography>
        <div className="text-muted ml-auto flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs tabular-nums">
          <span className="wrap-anywhere">{language}</span>
          <span>
            提交于{' '}
            <time dateTime={value.createdAt}>
              {submissionTimeFormat.format(new Date(value.createdAt))}
            </time>
          </span>
        </div>
      </div>
      <div className="text-muted flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
        <span title={value.id}>#{value.id.slice(-8)}</span>
        {value.passedTestcaseCount !== undefined && value.testcaseCount !== undefined ? (
          <span>
            通过 {value.passedTestcaseCount} / {value.testcaseCount}
          </span>
        ) : null}
        {value.cpuNs !== undefined ? <span>CPU {value.cpuNs / 1_000_000} ms</span> : null}
        {value.memoryBytes !== undefined ? <span>内存 {value.memoryBytes / 1024} KiB</span> : null}
      </div>
      {value.message && (value.verdict === 'CE' || value.verdict === 'SE') ? (
        <pre className="border-border bg-surface-secondary max-h-40 overflow-auto rounded-md border p-3 font-mono text-xs break-words whitespace-pre-wrap">
          {value.message}
        </pre>
      ) : null}
    </section>
  );
}
