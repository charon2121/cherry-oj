import { Button, Chip, cn, Disclosure, Spinner } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronRight, CircleAlert, FileCode2 } from 'lucide-react';
import { useState } from 'react';

import type {
  VerificationKind,
  VerificationPoint,
  VerificationRun,
  VerificationVerdict,
} from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { getVerificationReport, inProgress } from '../api/verification-api';

export const verificationLabels: Record<VerificationKind, string> = {
  ORACLE: '核对答案',
  INPUT: '检查输入',
  CUSTOM: '自定义校验',
};
const verdicts: Record<VerificationVerdict, string> = {
  PASSED: '通过',
  REJECTED: '程序不认可',
  MISMATCH: '答案不符',
  FORMAT_ERROR: '格式错误',
  COMPILE_ERROR: '编译失败',
  TIMEOUT: '运行超时',
  MEMORY_LIMIT: '内存超限',
  OUTPUT_LIMIT: '输出超限',
  RUNTIME_ERROR: '运行错误',
  PROTOCOL_ERROR: '验证程序输出无效',
  NODE_ERROR: '执行情况未知',
  SKIPPED: '未执行',
};
export const verificationTargets = {
  CURRENT: '已保存数据',
  CANDIDATE: '候选数据',
  EXAMPLES: '自编对照',
};

function status(run: VerificationRun) {
  if (run.status === 'RUNNING') return '运行中';
  if (run.status === 'QUEUED') return '排队中';
  if (run.status === 'CANCELLED') return '已取消';
  if (run.status === 'SUCCEEDED') return '全部通过';
  if (run.counts.unconfirmed) return '回执不完整';
  if (run.counts.executed === 0) return '未执行';
  return '未全部通过';
}

function RunTitle({ run }: { run: VerificationRun }) {
  const { counts: c } = run;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <Chip
        size="sm"
        variant="soft"
        color={
          inProgress(run) || run.stale
            ? 'default'
            : run.status === 'SUCCEEDED'
              ? 'success'
              : 'warning'
        }
      >
        {status(run)}
      </Chip>
      {run.stale && (
        <Chip size="sm" variant="secondary">
          已过期
        </Chip>
      )}
      <span className="font-medium">{verificationLabels[run.kind]}</span>
      <span>
        {verificationTargets[run.target]} · {c.total} 组
      </span>
      <span className="text-muted">{run.version === null ? '临时程序' : 'v' + run.version}</span>
    </span>
  );
}

export function VerificationHistory({
  runs,
  open,
}: {
  runs: VerificationRun[];
  open: (id: string) => void;
}) {
  if (!runs.length) return <p className="text-muted py-10 text-center text-sm">还没有验证记录</p>;
  return (
    <ul className="divide-separator divide-y">
      {runs.map((run) => (
        <li key={run.id}>
          <Button
            variant="ghost"
            className="h-auto w-full justify-start px-2 py-3 text-left whitespace-normal"
            onPress={() => open(run.id)}
          >
            <span className="grid min-w-0 flex-1 gap-1">
              <RunTitle run={run} />
              <span className="text-muted text-sm font-normal tabular-nums">
                {new Date(run.createdAt).toLocaleString()} · {run.testDataDigest.slice(0, 10)}
                {!inProgress(run) && ' · 通过 ' + run.counts.passed + ' 组'}
              </span>
            </span>
            <ChevronRight aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  );
}

function CaseResult({ point: p }: { point: VerificationPoint }) {
  const ok = p.verdict === 'PASSED';
  return (
    <li className="grid min-w-0 gap-2 py-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {ok ? (
          <Check className="text-success size-4" aria-hidden />
        ) : (
          <CircleAlert className="text-warning size-4" aria-hidden />
        )}
        <code className="min-w-0 wrap-anywhere">{p.name}</code>
        <span className={cn(!ok && 'text-warning-soft-foreground')}>{verdicts[p.verdict]}</span>
      </div>
      {p.reason && <p className="text-muted wrap-anywhere whitespace-pre-wrap">{p.reason}</p>}
      {(p.expected !== null || p.actual !== null) && (
        <div className="grid min-w-0 gap-2 sm:auto-cols-fr sm:grid-flow-col">
          {(
            [
              ['已有答案', p.expected],
              ['程序输出', p.actual],
            ] as const
          ).map(([label, text]) =>
            text === null ? null : (
              <div className="bg-default/50 rounded-field min-w-0 p-3" key={label}>
                <p className="text-muted mb-1">{label}</p>
                <pre className="font-mono wrap-anywhere whitespace-pre-wrap">
                  {text === '' ? '（空）' : text}
                </pre>
              </div>
            ),
          )}
        </div>
      )}
      {p.truncated && <span className="text-muted">仅展示输出片段</span>}
    </li>
  );
}

export function VerificationReportView({
  problemId,
  adminId,
  runId,
}: {
  problemId: string;
  adminId: string;
  runId: string;
}) {
  const [showAll, setShowAll] = useState(false);
  const [limit, setLimit] = useState(50);
  const report = useQuery({
    queryKey: ['admin', adminId, 'verification', problemId, runId],
    queryFn: ({ signal }) => getVerificationReport(adminId, problemId, runId, signal),
    retry: false,
    gcTime: 0,
    refetchInterval: (query) =>
      query.state.status === 'success' && query.state.data && inProgress(query.state.data.run)
        ? 1300
        : false,
  });
  if (report.isError)
    return (
      <div role="alert">
        <p>{apiErrorMessage(report.error, '报告暂不可用。')}</p>
        <Button variant="secondary" onPress={() => void report.refetch()}>
          重试
        </Button>
      </div>
    );
  if (!report.data) return <Spinner aria-label="正在读取验证报告" />;
  const { run, points, source } = report.data;
  const c = run.counts;
  const failed = points.filter((p) => p.verdict !== 'PASSED');
  const visible = failed.length && !showAll ? failed : points;
  return (
    <div className="grid min-w-0 gap-3">
      <RunTitle run={run} />
      <div
        role="status"
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums"
      >
        {inProgress(run) ? (
          <>
            <Spinner size="sm" />
            可以关闭窗口，稍后在验证记录中查看。
          </>
        ) : (
          <>
            <span>实际执行 {c.executed} 组</span>
            <span>通过 {c.passed} 组</span>
            {c.executed > c.passed && <span>未通过 {c.executed - c.passed} 组</span>}
            {c.skipped > 0 && <span>未执行 {c.skipped} 组</span>}
            {c.unconfirmed > 0 && <span>无法确认 {c.unconfirmed} 组</span>}
          </>
        )}
      </div>
      {run.stale && (
        <p className="text-warning-soft-foreground text-sm">程序或数据已变化，以下仅为当次结果。</p>
      )}
      {run.reason && <p className="text-muted text-sm">{run.reason}</p>}
      <Disclosure>
        <Disclosure.Heading>
          <Button slot="trigger" variant="ghost" size="sm">
            <FileCode2 aria-hidden />
            当次程序与指纹
            <Disclosure.Indicator />
          </Button>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body className="min-w-0">
            <p className="text-muted pb-2 font-mono text-sm wrap-anywhere">{run.testDataDigest}</p>
            <pre className="bg-default/50 rounded-field p-3 font-mono text-sm wrap-anywhere whitespace-pre-wrap">
              {source}
            </pre>
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
      {failed.length > 0 && failed.length < points.length && (
        <Button
          size="sm"
          variant="secondary"
          className="justify-self-start"
          onPress={() => {
            setShowAll(!showAll);
            setLimit(50);
          }}
        >
          {showAll ? '仅看异常' : '查看全部 ' + points.length + ' 组'}
        </Button>
      )}
      <ul className="divide-separator min-w-0 divide-y">
        {visible.slice(0, limit).map((point) => (
          <CaseResult key={point.name} point={point} />
        ))}
      </ul>
      {visible.length > limit && (
        <Button variant="secondary" onPress={() => setLimit(limit + 50)}>
          显示更多
        </Button>
      )}
    </div>
  );
}
