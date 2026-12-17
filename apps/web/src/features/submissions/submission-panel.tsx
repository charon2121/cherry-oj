import { Button, cn, ProgressBar, Tooltip, Typography } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  CircleCheck,
  CircleX,
  FileCode2,
  LoaderCircle,
  Play,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';

import { languageName, problemLanguage } from '@/features/languages/language';
import { catalogProgressKeys } from '@/features/problems/api/catalog-progress';
import type { ProblemDetail, SubmissionData } from '@/generated/api';
import { answerSourceError } from '@/lib/answer-source';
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
  shortcutScope,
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
  shortcutScope: RefObject<HTMLElement | null>;
  runControl?: ReactNode;
  /** 即使结果标签未激活，提交前的反馈也应紧邻操作栏。 */
  renderResults?: (results: ReactNode, actions: ReactNode, feedback: ReactNode) => ReactNode;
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
        error: '无法读取本机提交恢复记录。请先备份代码，恢复浏览器存储后刷新页面。',
      };
    }
  });
  const [recovery, setRecovery] = useState(initial.recovery);
  const [storageError, setStorageError] = useState(initial.error);
  const [notice, setNotice] = useState('');
  const submitHelp = useId();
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
      void queryClient.invalidateQueries({ queryKey: catalogProgressKeys.all(userId) });
      void queryClient.invalidateQueries({
        queryKey: ['submission-history', userId, problem.problemId],
      });
      try {
        save({ ...original, submissionId: value.id });
      } catch {
        setStorageError('已受理。恢复记录未保存到本机，请保留当前页面链接。');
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
    if (shown?.status !== 'DONE') return;
    void queryClient.invalidateQueries({ queryKey: catalogProgressKeys.all(userId) });
    void queryClient.invalidateQueries({
      queryKey: ['submission-history', userId, problem.problemId],
    });
  }, [shown?.status, shown?.id, queryClient, userId, problem.problemId]);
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
  const sourceError = answerSourceError(source);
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
      setStorageError('无法保存提交恢复记录，尚未发送。请恢复浏览器存储后重试。');
      return;
    }
    setStorageError('');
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
  const idle =
    !shown && !id && !requestKey && !notice && !storageError && !submit.isPending && !disabled;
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
        className="text-surface-foreground space-y-2 empty:hidden"
        role="status"
        aria-live="polite"
      >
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
      </div>
      {shown && !disabled && !submit.isPending ? (
        <div className="space-y-2">
          {difference ? (
            <Typography type="body-sm" role="status" className="text-warning-soft-foreground">
              {difference}
            </Typography>
          ) : null}
          <SubmissionResult
            value={shown}
            language={languageName({ allowedLanguages: resultLanguages }, shown.languageId)}
          >
            {onOpenHistory ? (
              <Button size="sm" variant="ghost" onPress={() => onOpenHistory(shown.id)}>
                <FileCode2 aria-hidden="true" />
                查看提交代码
              </Button>
            ) : null}
          </SubmissionResult>
        </div>
      ) : null}
      {idle ? (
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
  const blocked =
    initial.error ||
    (disabled
      ? '登录状态或题目状态暂时无法确认，提交与查询已暂停。'
      : (sourceError ??
        (busy
          ? '正在处理上次提交。'
          : unknown && !notAccepted
            ? '请先在提交结果中确认原请求。'
            : '')));
  const feedback = (
    <div
      id={submitHelp}
      role="status"
      className={
        storageError
          ? 'text-danger-soft-foreground shrink-0 px-3 py-2 text-sm wrap-anywhere @md/console:px-4'
          : 'sr-only'
      }
    >
      {storageError || blocked}
    </div>
  );
  // ⌘/Ctrl + Shift + Enter 提交：比运行多按一个 Shift，提交会留下记录，不该误触。
  useModEnter(shortcutScope, true, () => {
    if (!blocked) send();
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
          className="max-[360px]:[&_svg]:hidden"
          isDisabled={Boolean(blocked)}
          onPress={() => send()}
          aria-label={submit.isPending ? '正在提交…' : '提交'}
          isPending={submit.isPending}
          {...(storageError || blocked ? { 'aria-describedby': submitHelp } : {})}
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
        {renderResults(results, actions, feedback)}
      </div>
    );
  }
  return (
    <div className="max-h-1/2 shrink-0 space-y-3 overflow-y-auto px-4 py-3">
      <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>
      {feedback}
      {!runControl ? (
        <Typography type="body-xs" color="muted" id="run-unavailable">
          自定义运行暂未开放。
        </Typography>
      ) : null}
      {results}
    </div>
  );
}

export function SubmissionResult({
  value,
  language,
  children,
}: {
  value: SubmissionData;
  language: string;
  children?: ReactNode;
}) {
  const finished = value.status === 'DONE';
  const accepted = finished && value.verdict === 'AC';
  const platformError = finished && value.verdict === 'SE';
  const Icon = !finished
    ? LoaderCircle
    : accepted
      ? CircleCheck
      : platformError
        ? TriangleAlert
        : CircleX;
  const judging = value.status === 'JUDGING';
  const progress =
    judging && value.executedTestcaseCount !== undefined && value.testcaseCount !== undefined
      ? { value: value.executedTestcaseCount, maxValue: value.testcaseCount }
      : undefined;
  const label =
    finished && value.verdict
      ? `${value.verdict} · ${verdictLabels[value.verdict]}`
      : progress
        ? `正在判题 ${progress.value} / ${progress.maxValue}`
        : judging
          ? '正在判题'
          : '等待判题';
  return (
    <section aria-label="本次提交结果" className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Typography
            type="body"
            weight="semibold"
            className={cn(
              'flex min-w-0 items-center gap-2 tabular-nums',
              !finished
                ? 'text-surface-foreground'
                : accepted
                  ? 'text-success-soft-foreground'
                  : platformError
                    ? 'text-warning-soft-foreground'
                    : 'text-danger-soft-foreground',
            )}
          >
            <Icon
              aria-hidden="true"
              className={cn('size-5 shrink-0', !finished && 'motion-safe:animate-spin')}
            />
            {label}
          </Typography>
          {value.passedTestcaseCount !== undefined && value.testcaseCount !== undefined ? (
            <span className="text-surface-foreground text-sm tabular-nums">
              通过 {value.passedTestcaseCount} / {value.testcaseCount}
            </span>
          ) : null}
        </div>
        {children ? <div className="ml-auto">{children}</div> : null}
      </div>
      {!finished ? (
        <ProgressBar size="sm" aria-label="判题进度" {...(progress ?? { isIndeterminate: true })}>
          <ProgressBar.Track>
            <ProgressBar.Fill />
          </ProgressBar.Track>
        </ProgressBar>
      ) : null}
      {value.message && (value.verdict === 'CE' || value.verdict === 'SE') ? (
        <pre className="bg-surface-secondary text-surface-secondary-foreground scrollbar max-h-48 overflow-auto rounded-lg p-3 font-mono text-sm wrap-anywhere whitespace-pre-wrap">
          {value.message}
        </pre>
      ) : null}
      {value.cpuNs !== undefined || value.memoryBytes !== undefined ? (
        <div className="text-surface-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
          {value.cpuNs !== undefined ? <span>CPU {value.cpuNs / 1_000_000} ms</span> : null}
          {value.memoryBytes !== undefined ? (
            <span>内存 {value.memoryBytes / 1024} KiB</span>
          ) : null}
        </div>
      ) : null}
      <div className="text-muted flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-xs tabular-nums">
        <span className="wrap-anywhere">{language}</span>
        <time dateTime={value.createdAt}>
          {submissionTimeFormat.format(new Date(value.createdAt))}
        </time>
        <span title={value.id} className="font-mono">
          #{value.id.slice(-8)}
        </span>
      </div>
    </section>
  );
}
