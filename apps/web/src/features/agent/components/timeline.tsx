import { Button, cn, Spinner, Typography } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import {
  ArrowUpRight,
  CircleCheck,
  FileText,
  Paperclip,
  ShieldCheck,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { memo } from 'react';
import Markdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';

import { CopyButton } from '@/components/copy-button';
import { markdownProseClasses } from '@/components/editors/markdown-prose';
import type {
  AgentAction,
  AgentArtifact,
  AgentBot,
  AgentConfig,
  AgentDetail,
  AgentMessage,
} from '@/generated/api';

import type { useMessages } from '../hooks/use-chat';
import { BotMark } from './bot-mark';
import type { Inspector } from './inspector';

export const actionLabels: Record<AgentAction['status'], string> = {
  PENDING: '待审批',
  READY: '等待执行',
  RUNNING: '执行中',
  WAITING: '等待结果',
  SUCCEEDED: '已完成',
  REJECTED: '已拒绝',
  CANCELLED: '已取消',
  FAILED: '未完成',
};

export const Reply = memo(function Reply({ text }: { text: string }) {
  return (
    <div className="min-w-0 overflow-x-auto">
      <Typography.Prose
        className={cn(markdownProseClasses, '[&_pre]:max-w-full [&_pre]:overflow-auto')}
      >
        <Markdown
          skipHtml
          disallowedElements={['img', 'a']}
          unwrapDisallowed
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[rehypeSanitize]}
        >
          {text}
        </Markdown>
      </Typography.Prose>
    </div>
  );
});

type Item =
  | { kind: 'message'; item: AgentMessage }
  | { kind: 'action'; item: AgentAction }
  | { kind: 'artifact'; item: AgentArtifact };

function timeline(messages: AgentMessage[], state: AgentDetail) {
  const from = messages[0]?.createdAt;
  const inRange = (row: { createdAt: string }) =>
    !from || Date.parse(row.createdAt) >= Date.parse(from);
  const result: Item[] = [
    ...messages.map((item) => ({ kind: 'message' as const, item })),
    ...state.actions
      .filter(
        (item) =>
          inRange(item) && !(item.tool === 'artifact_create' && item.status === 'SUCCEEDED'),
      )
      .map((item) => ({ kind: 'action' as const, item })),
    ...state.artifacts.filter(inRange).map((item) => ({ kind: 'artifact' as const, item })),
  ];
  return result.sort((a, b) =>
    a.kind === 'message' && b.kind === 'message'
      ? a.item.sequence - b.item.sequence
      : Date.parse(a.item.createdAt) - Date.parse(b.item.createdAt),
  );
}

type Inspect = (value: Inspector) => void;

export function ActionRow({
  action,
  config,
  inspect,
}: {
  action: AgentAction;
  config: AgentConfig;
  inspect: Inspect;
}) {
  const waiting = action.status === 'PENDING';
  const busy = action.status === 'RUNNING' || action.status === 'WAITING';
  const label = config.tools.find((t) => t.name === action.tool)?.label ?? action.tool;
  if (waiting) {
    return (
      <div
        data-pending-operation={action.id}
        className="bg-surface text-surface-foreground shadow-surface border-separator flex min-w-0 flex-wrap items-center gap-2 rounded-xl border p-3"
      >
        <ShieldCheck aria-hidden className="text-warning-soft-foreground size-4 shrink-0" />
        <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">{label}</span>
        <Button
          size="sm"
          variant="secondary"
          onPress={() => inspect({ type: 'action', id: action.id })}
        >
          核对并审批
        </Button>
      </div>
    );
  }
  const Icon =
    action.status === 'SUCCEEDED'
      ? CircleCheck
      : action.status === 'FAILED'
        ? TriangleAlert
        : Wrench;
  const record = (
    <Button
      variant="ghost"
      className="min-w-0 flex-1 justify-start"
      onPress={() => inspect({ type: 'action', id: action.id })}
      aria-label={`${label} · ${actionLabels[action.status]}`}
    >
      {busy ? (
        <Spinner size="sm" aria-hidden />
      ) : (
        <Icon
          aria-hidden
          className={cn(
            action.status === 'FAILED' && 'text-danger-soft-foreground',
            action.status === 'SUCCEEDED' && 'text-success-soft-foreground',
          )}
        />
      )}
      <span className="truncate text-left">{action.summary}</span>
      {action.status !== 'SUCCEEDED' && (
        <span className="text-muted ml-auto text-xs font-normal">
          {actionLabels[action.status]}
        </span>
      )}
    </Button>
  );
  if (action.status !== 'SUCCEEDED' || action.tool !== 'problem_create' || !action.problemId)
    return record;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {record}
      <Link
        to="/admin/problems/$problemId"
        params={{ problemId: action.problemId }}
        target="_blank"
        rel="noopener noreferrer"
        className="text-foreground focus-visible:outline-focus inline-flex items-center gap-1 py-2 text-sm underline underline-offset-4"
      >
        打开题目
        <ArrowUpRight aria-hidden className="size-4" />
      </Link>
    </div>
  );
}

export function ArtifactRow({ item, inspect }: { item: AgentArtifact; inspect: Inspect }) {
  return (
    <Button
      className="min-w-0 justify-start"
      variant="outline"
      onPress={() => inspect({ type: 'artifact', id: item.id })}
    >
      <FileText aria-hidden />
      <span className="truncate">{item.title}</span>
    </Button>
  );
}
export function Timeline({
  history,
  state,
  bot,
  config,
  inspect,
}: {
  history: ReturnType<typeof useMessages>;
  state: AgentDetail;
  bot: AgentBot;
  config: AgentConfig;
  inspect: Inspect;
}) {
  const lastReply = new Map(
    history.messages
      .filter((message) => message.role === 'ASSISTANT')
      .map((message) => [message.runId, message.id]),
  );
  return (
    <>
      {timeline(history.messages, state).map((row) => {
        if (row.kind === 'action')
          return (
            <ActionRow key={row.item.id} action={row.item} config={config} inspect={inspect} />
          );
        if (row.kind === 'artifact')
          return <ArtifactRow key={row.item.id} item={row.item} inspect={inspect} />;
        const message = row.item;
        const attachment = state.artifacts.find((a) => a.id === message.artifactId);
        if (message.role === 'USER')
          return (
            <article
              key={message.id}
              aria-label="我"
              className="bg-accent-soft text-accent-soft-foreground grid max-w-[90%] min-w-0 justify-self-end rounded-2xl px-4 py-3 text-sm leading-6 wrap-anywhere whitespace-pre-wrap sm:max-w-[80%]"
            >
              {attachment && (
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => inspect({ type: 'artifact', id: attachment.id })}
                >
                  <Paperclip aria-hidden />
                  <span className="truncate">{attachment.title}</span>
                </Button>
              )}
              {message.text}
            </article>
          );
        if (message.role === 'SYSTEM')
          return (
            <Typography
              key={message.id}
              type="body-sm"
              className="text-muted wrap-anywhere"
              role="status"
            >
              {message.text}
            </Typography>
          );
        return (
          <article
            key={message.id}
            aria-label={bot.name}
            className="flex min-w-0 items-start gap-3"
          >
            <span className="max-sm:hidden">
              <BotMark avatar={bot.avatar} />
            </span>
            <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1 pt-1.5">
              <Reply text={message.text} />
              {lastReply.get(message.runId) === message.id && (
                <CopyButton compact label="复制回复" value={message.text} />
              )}
            </div>
          </article>
        );
      })}
      {history.unsent.map(({ request, failure }) => (
        <div
          key={request.clientMessageId}
          className="grid max-w-[90%] min-w-0 justify-items-end gap-1 justify-self-end"
        >
          <div className="bg-accent-soft text-accent-soft-foreground max-w-full rounded-2xl px-4 py-3 text-sm leading-6 wrap-anywhere whitespace-pre-wrap">
            {request.text}
          </div>
          {failure ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
              <span role="alert" className="text-danger-soft-foreground wrap-anywhere">
                {failure}
              </span>
              <Button
                size="sm"
                variant="secondary"
                isDisabled={!config.enabled}
                onPress={() => history.retry(request)}
              >
                重试发送
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onPress={() => history.discard(request.clientMessageId)}
              >
                移除
              </Button>
            </div>
          ) : (
            <Spinner aria-label="正在发送" size="sm" />
          )}
        </div>
      ))}
    </>
  );
}
