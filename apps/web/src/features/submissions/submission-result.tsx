import {
  Button,
  cn,
  Disclosure,
  ProgressBar,
  ScrollShadow,
  Spinner,
  Typography,
} from '@heroui/react';
import {
  Bug,
  CircleCheck,
  CircleX,
  Clock3,
  Cpu,
  FileWarning,
  FileX2,
  History,
  ListX,
  type LucideIcon,
  MemoryStick,
  Timer,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { CopyButton } from '@/components/copy-button';
import type { SubmissionData } from '@/generated/api';
import { verdictLabels } from '@/lib/verdict-labels';

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function formatSubmissionTime(createdAt: string) {
  return timeFormat.format(new Date(createdAt)).replaceAll('/', '-');
}

const measurement = new Intl.NumberFormat('zh-CN', {
  maximumFractionDigits: 2,
  useGrouping: false,
});

export function formatCpu(cpuNs: number) {
  if (cpuNs > 0 && cpuNs < 10_000) return '<0.01 ms';
  return `${measurement.format(cpuNs / 1_000_000)} ms`;
}

export function formatMemory(memoryBytes: number) {
  if (memoryBytes > 0 && memoryBytes < 1024) return `${memoryBytes} B`;
  if (memoryBytes < 1_048_576) return `${measurement.format(memoryBytes / 1024)} KiB`;
  return `${measurement.format(memoryBytes / 1_048_576)} MiB`;
}

const verdictStyles = {
  AC: { icon: CircleCheck, color: 'text-success-soft-foreground' },
  WA: { icon: CircleX, color: 'text-danger-soft-foreground' },
  PE: { icon: ListX, color: 'text-danger-soft-foreground' },
  CE: { icon: FileX2, color: 'text-danger-soft-foreground' },
  RE: { icon: Bug, color: 'text-danger-soft-foreground' },
  TLE: { icon: Timer, color: 'text-warning-soft-foreground' },
  MLE: { icon: MemoryStick, color: 'text-warning-soft-foreground' },
  OLE: { icon: FileWarning, color: 'text-warning-soft-foreground' },
  SE: { icon: TriangleAlert, color: 'text-warning-soft-foreground' },
} satisfies Record<NonNullable<SubmissionData['verdict']>, { icon: LucideIcon; color: string }>;

function judgingProgress(value: SubmissionData) {
  return value.status === 'JUDGING' &&
    value.executedTestcaseCount !== undefined &&
    value.testcaseCount !== undefined
    ? { value: value.executedTestcaseCount, maxValue: value.testcaseCount }
    : undefined;
}

export function SubmissionVerdict({
  value,
  compact = false,
}: {
  value: SubmissionData;
  compact?: boolean;
}) {
  const verdict = value.status === 'DONE' ? value.verdict : undefined;
  const style = verdict ? verdictStyles[verdict] : undefined;
  const Icon = style?.icon ?? Clock3;
  const progress = !compact && judgingProgress(value);
  const label = verdict
    ? `${verdict} · ${verdictLabels[verdict]}`
    : progress
      ? `正在判题 ${progress.value} / ${progress.maxValue}`
      : value.status === 'JUDGING'
        ? '正在判题'
        : '等待判题';
  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center tabular-nums',
        compact ? 'gap-1.5 text-sm font-medium' : 'gap-2 text-lg font-semibold',
        style?.color ?? (value.status === 'JUDGING' ? 'text-accent-soft-foreground' : 'text-muted'),
      )}
    >
      {value.status === 'JUDGING' ? (
        <Spinner
          aria-hidden="true"
          color="current"
          size={compact ? 'sm' : 'md'}
          className="shrink-0 motion-reduce:animate-none"
        />
      ) : (
        <Icon aria-hidden="true" className={compact ? 'size-4 shrink-0' : 'size-5 shrink-0'} />
      )}
      {label}
    </span>
  );
}

function CompileDiagnostic({ message }: { message: string }) {
  // 只摘录编译器明确标注的文件与行列。原文中的空格和换行用于对齐错误指针。
  const diagnostic = /^((?:[\w.-]+|<file>):\d+(?::\d+)?):[ \t]*(?:fatal )?error:[ \t]*(.+)$/m.exec(
    message,
  );
  return (
    <div className="bg-surface-secondary text-surface-secondary-foreground min-w-0 rounded-lg px-3 pt-1 pb-3">
      <div className="flex items-center justify-between gap-2">
        {diagnostic ? (
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 py-1 text-sm">
            <span className="text-danger-soft-foreground font-mono wrap-anywhere">
              {diagnostic[1]}
            </span>
            <span className="line-clamp-2 min-w-0 wrap-anywhere">{diagnostic[2]}</span>
          </div>
        ) : (
          <Typography type="body-sm" weight="medium">
            编译诊断
          </Typography>
        )}
        <CopyButton compact value={message} label="复制编译诊断" />
      </div>
      <ScrollShadow
        role="region"
        orientation="horizontal"
        size={16}
        tabIndex={0}
        aria-label="编译器输出"
        className="max-h-48 overflow-y-auto"
      >
        <pre className="font-mono text-sm whitespace-pre">{message}</pre>
      </ScrollShadow>
    </div>
  );
}

function ResultDetails({ value }: { value: SubmissionData }) {
  return (
    <div className="min-w-0 space-y-2">
      {value.cpuNs !== undefined || value.memoryBytes !== undefined ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm tabular-nums">
          {value.cpuNs !== undefined ? (
            <span className="inline-flex items-center gap-1.5" title={`${value.cpuNs} ns`}>
              <Cpu aria-hidden="true" className="text-muted size-4 shrink-0" />
              CPU {formatCpu(value.cpuNs)}
            </span>
          ) : null}
          {value.memoryBytes !== undefined ? (
            <span className="inline-flex items-center gap-1.5" title={`${value.memoryBytes} B`}>
              <MemoryStick aria-hidden="true" className="text-muted size-4 shrink-0" />
              内存 {formatMemory(value.memoryBytes)}
            </span>
          ) : null}
        </div>
      ) : null}
      {value.message && value.verdict === 'CE' ? (
        <CompileDiagnostic key={value.id} message={value.message} />
      ) : null}
      {value.message && value.verdict === 'SE' ? (
        <Typography type="body-sm" className="wrap-anywhere whitespace-pre-wrap">
          {value.message}
        </Typography>
      ) : null}
    </div>
  );
}

type SubmissionResultProps = {
  value: SubmissionData;
  language: string;
  children?: ReactNode;
  historical?: boolean;
  alsoInHistory?: boolean;
};

export function SubmissionResult({
  value,
  language,
  children,
  historical = false,
  alsoInHistory = false,
}: SubmissionResultProps) {
  const progress = judgingProgress(value);
  const Origin = historical ? History : Upload;
  const hasDetails =
    value.status === 'DONE' &&
    (value.cpuNs !== undefined ||
      value.memoryBytes !== undefined ||
      (value.message && (value.verdict === 'CE' || value.verdict === 'SE')));
  const headline = (
    <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <SubmissionVerdict value={value} />
      {value.passedTestcaseCount !== undefined && value.testcaseCount !== undefined ? (
        <span className="text-sm font-medium tabular-nums">
          通过 {value.passedTestcaseCount} / {value.testcaseCount}
        </span>
      ) : null}
    </div>
  );

  return (
    <section
      aria-label={historical ? '历史提交结果' : '本次提交结果'}
      className="text-surface-foreground min-w-0 space-y-2"
    >
      <div className="text-muted flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <Origin aria-hidden="true" className="size-3.5" />
          {historical ? '历史提交' : '本次提交'}
          <span title={value.id} className="font-mono">
            #{value.id.slice(-8)}
          </span>
        </span>
        <span className="min-w-0 wrap-anywhere">{language}</span>
        <time dateTime={value.createdAt}>{formatSubmissionTime(value.createdAt)}</time>
      </div>
      {alsoInHistory && hasDetails ? (
        <Disclosure key={value.id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {headline}
            <Disclosure.Heading>
              <Button slot="trigger" variant="ghost" size="sm">
                结果详情
                <Disclosure.Indicator />
              </Button>
            </Disclosure.Heading>
          </div>
          <Disclosure.Content>
            <Disclosure.Body className="pt-2">
              <ResultDetails value={value} />
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            {headline}
            {children}
          </div>
          {hasDetails ? <ResultDetails value={value} /> : null}
        </>
      )}
      {value.status !== 'DONE' ? (
        <ProgressBar size="sm" aria-label="判题进度" {...(progress ?? { isIndeterminate: true })}>
          <ProgressBar.Track>
            <ProgressBar.Fill />
          </ProgressBar.Track>
        </ProgressBar>
      ) : null}
    </section>
  );
}
