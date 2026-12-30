import { Button, Disclosure } from '@heroui/react';
import { useState } from 'react';

import { useAdminId } from '@/features/auth/lib/admin-id';
import {
  verificationLabels,
  VerificationReportView,
  verificationTargets,
} from '@/features/problems/components/verification-report';
import type {
  AgentDriverVerification,
  AgentVerificationResult,
  VerificationCounts,
} from '@/generated/api';

function Counts({ value: c }: { value: VerificationCounts }) {
  return (
    <>
      执行 {c.executed}/{c.total} · 通过 {c.passed}
      {c.skipped > 0 && <> · 未执行 {c.skipped}</>}
      {c.unconfirmed > 0 && <> · 无法确认 {c.unconfirmed}</>}
    </>
  );
}

export function ExecutionBreakdown({ proof }: { proof: AgentDriverVerification }) {
  if (!proof.edge || !proof.formal) return null;
  return (
    <span className="text-muted mt-1 grid gap-1 text-sm tabular-nums">
      <span>
        边界用例 · <Counts value={proof.edge} />
      </span>
      <span>
        正式数据 · <Counts value={proof.formal} />
      </span>
    </span>
  );
}

export function VerificationSummary({
  problemId,
  result: r,
}: {
  problemId: string | null;
  result: AgentVerificationResult;
}) {
  const adminId = useAdminId();
  const [expanded, setExpanded] = useState(false);
  const coverage = r.coverage;
  const partial = coverage?.fullBatch === false;
  const original = (n: number) => coverage?.originalOrdinals[n - 1] ?? n;
  const failures = r.failedOrdinals.map((n) => original(n) || '本批 ' + n + '（原序号不确定）');
  return (
    <div className="grid min-w-0 gap-1 text-sm wrap-anywhere tabular-nums">
      <p className="font-medium">
        {verificationTargets[r.target]} · {verificationLabels[r.kind]} ·{' '}
        {r.stale
          ? r.passed
            ? '当次通过'
            : '已过期'
          : partial
            ? '局部复验'
            : r.passed
              ? '已通过'
              : '未通过'}
      </p>
      <p>
        <Counts value={r.counts} />
      </p>
      {partial && (
        <p>
          原共 {coverage.originalTotal} 组 · 本批对应{' '}
          {coverage.originalOrdinals.map((n) => n || '未定位').join('、')}
        </p>
      )}
      {failures.length > 0 && (
        <p>
          未通过的自编对照 · {partial ? '按原组号 ' : ''}第 {failures.join('、')} 组
        </p>
      )}
      {!!coverage?.changedOrdinals.length && (
        <p>已调整预期 · 原第 {coverage.changedOrdinals.join('、')} 组</p>
      )}
      {!!coverage?.unchangedRounds && <p>连续 {coverage.unchangedRounds} 轮通过数未提高</p>}
      {r.reason && (
        <p className={r.passed ? 'text-muted' : 'text-warning-soft-foreground'}>{r.reason}</p>
      )}
      {problemId && (
        <Disclosure isExpanded={expanded} onExpandedChange={setExpanded}>
          <Disclosure.Heading>
            <Button slot="trigger" size="sm" variant="ghost">
              逐组报告
              <Disclosure.Indicator />
            </Button>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="min-w-0 px-0">
              {expanded && (
                <VerificationReportView
                  key={r.runId}
                  problemId={problemId}
                  adminId={adminId}
                  runId={r.runId}
                />
              )}
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      )}
    </div>
  );
}
