import './timeline.css';

import { Button, buttonVariants, cn, ScrollShadow, Spinner, Typography } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, FileText, Paperclip, ShieldCheck } from 'lucide-react';
import { Fragment, memo } from 'react';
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

import type { PendingMessage, useMessages } from '../hooks/use-chat';
import { assignment } from '../run-state';
import { BotMark } from './bot-mark';
import type { ReviewTarget } from './review';

export const Reply = memo(function Reply({ text }: { text: string }) {
  return (
    <div className="min-w-0 overflow-x-auto">
      <Typography.Prose
        className={cn(markdownProseClasses, '[&_pre]:max-w-full [&_pre]:overflow-auto')}
      >
        <Markdown
          components={{
            td: ({ children, style }) => (
              <td
                style={style}
                className={
                  typeof children === 'string' && /^[\w.+-]+$/.test(children)
                    ? 'whitespace-nowrap'
                    : undefined
                }
              >
                {children}
              </td>
            ),
            table: ({ children }) => (
              <ScrollShadow
                orientation="horizontal"
                size={16}
                role="region"
                aria-label="回复表格，可横向滚动"
                tabIndex={0}
                className="focus-visible:outline-focus max-w-full overflow-x-auto overscroll-x-contain rounded-sm wrap-normal focus-visible:outline-2 focus-visible:-outline-offset-2 [&_code]:whitespace-nowrap [&_table]:w-max! [&_table]:min-w-full [&_table]:table-auto [&_td]:max-w-72 [&_td]:min-w-20 [&_th]:whitespace-nowrap"
              >
                <table>{children}</table>
              </ScrollShadow>
            ),
          }}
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

type Sending = PendingMessage['request'] & {
  role: 'USER';
  id: string;
  createdAt: string;
  pending: PendingMessage;
  sequence?: never;
};

type Item =
  | { kind: 'message'; item: AgentMessage | Sending }
  | { kind: 'approval'; item: AgentAction }
  | { kind: 'problem'; item: AgentAction; problemId: string }
  | { kind: 'artifact'; item: AgentArtifact };

function timeline({ messages, unsent }: ReturnType<typeof useMessages>, state: AgentDetail) {
  const from = messages[0]?.createdAt;
  const inRange = (row: { createdAt: string }) =>
    !from || Date.parse(row.createdAt) >= Date.parse(from);
  const result: Item[] = [
    ...messages.map((item) => ({ kind: 'message' as const, item })),
    ...state.artifacts.filter(inRange).map((item) => ({ kind: 'artifact' as const, item })),
  ];
  // 完整调用记录留在任务详情。这里只插入需要本人处理或可直接打开的内容。
  for (const item of state.actions) {
    if (item.status === 'PENDING' && inRange(item)) {
      result.push({ kind: 'approval', item });
    } else if (
      item.tool === 'problem_create' &&
      item.status === 'SUCCEEDED' &&
      item.problemId &&
      inRange(item)
    ) {
      result.push({ kind: 'problem', item, problemId: item.problemId });
    }
  }
  result.sort((a, b) =>
    a.kind === 'message' && b.kind === 'message'
      ? (a.item.sequence ?? 0) - (b.item.sequence ?? 0)
      : Date.parse(a.item.createdAt) - Date.parse(b.item.createdAt),
  );
  for (const pending of unsent) {
    result.push({
      kind: 'message',
      item: {
        ...pending.request,
        id: pending.request.clientMessageId,
        role: 'USER',
        createdAt: pending.createdAt,
        pending,
      },
    });
  }
  return result;
}

type Inspect = (value: ReviewTarget) => void;

export function ApprovalRow({
  action,
  config,
  inspect,
}: {
  action: AgentAction;
  config: AgentConfig;
  inspect: Inspect;
}) {
  const label = config.tools.find((t) => t.name === action.tool)?.label ?? action.tool;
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

function timeBreak(created: Date, previous?: string) {
  if (!previous) return true;
  const before = new Date(previous);
  return (
    created.toDateString() !== before.toDateString() ||
    created.getTime() - before.getTime() >= 5 * 60_000
  );
}

function MessageTime({ created }: { created: Date }) {
  const today = new Date();
  const sameDay = created.toDateString() === today.toDateString();
  return (
    <time
      dateTime={created.toISOString()}
      className="text-muted justify-self-center py-1 text-xs tabular-nums"
    >
      {created.toLocaleString('zh-CN', {
        ...(created.getFullYear() !== today.getFullYear() && { year: 'numeric' }),
        ...(!sameDay && { month: 'long', day: 'numeric' }),
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })}
    </time>
  );
}

const sentBubble =
  'bg-accent-soft text-accent-soft-foreground max-w-full min-w-0 rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-sm leading-6 wrap-anywhere whitespace-pre-wrap pointer-coarse:text-base';

function Attachment({ item, inspect }: { item: AgentArtifact; inspect: Inspect }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="min-w-0"
      onPress={() => inspect({ type: 'artifact', id: item.id })}
    >
      <Paperclip aria-hidden />
      <span className="truncate">{item.title}</span>
    </Button>
  );
}

function Message({
  message,
  openTask,
  bot,
  attachment,
  inspect,
  continued,
  history,
  config,
}: {
  message: AgentMessage | Sending;
  openTask: ((runId: string) => void) | undefined;
  bot: AgentBot;
  attachment: AgentArtifact | undefined;
  inspect: Inspect;
  continued: boolean;
  history: ReturnType<typeof useMessages>;
  config: AgentConfig;
}) {
  const fresh =
    (message.sequence === undefined || message.sequence > history.initial.sequence) &&
    !(message.clientMessageId && history.initial.pending.has(message.clientMessageId));
  if (message.role === 'USER') {
    const pending = 'pending' in message ? message.pending : undefined;
    const relation =
      'runId' in message && message.clientMessageId
        ? assignment(history.previousRuns[message.clientMessageId], message.runId)
        : '';
    return (
      <article
        aria-label="我"
        data-message-sequence={message.sequence}
        className={cn(
          'grid max-w-[90%] min-w-0 justify-items-end gap-1 justify-self-end sm:max-w-[80%]',
          continued && '-mt-1',
        )}
      >
        <div className={cn(sentBubble, 'relative grid', fresh && 'agent-message-send')}>
          {pending && !pending.failure && (
            <span className="agent-send-progress absolute top-1/2 -left-6 -translate-y-1/2">
              <Spinner aria-label="正在发送" size="sm" />
            </span>
          )}
          {attachment && <Attachment item={attachment} inspect={inspect} />}
          {message.text}
        </div>
        {relation && (
          <Typography role="status" type="body-sm" color="muted" className="text-right">
            {relation}
          </Typography>
        )}
        {pending?.failure && (
          <div className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
            <span role="alert" className="text-danger-soft-foreground wrap-anywhere">
              {pending.failure}
            </span>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={!config.enabled}
              onPress={() => history.retry(pending.request)}
            >
              重试发送
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onPress={() => history.discard(pending.request.clientMessageId)}
            >
              移除
            </Button>
          </div>
        )}
      </article>
    );
  }
  if (message.role === 'SYSTEM') {
    const runId = message.runId;
    return (
      <Typography
        data-message-sequence={message.sequence}
        type="body-sm"
        className="text-muted justify-self-center text-center wrap-anywhere"
        role="status"
      >
        {message.text}
        {runId && openTask && (
          <Button className="ml-1" size="sm" variant="ghost" onPress={() => openTask(runId)}>
            查看关联任务
          </Button>
        )}
      </Typography>
    );
  }
  return (
    <article
      aria-label={bot.name}
      data-message-sequence={message.sequence}
      className={cn(
        'group/reply flex max-w-full min-w-0 items-start gap-1 justify-self-start sm:max-w-[90%] sm:gap-2',
        continued && '-mt-1 sm:ml-10',
      )}
    >
      {!continued && (
        <span className="max-sm:hidden">
          <BotMark small avatar={bot.avatar} avatarFileId={bot.avatarFileId} />
        </span>
      )}
      <div
        className={cn(
          'bg-surface text-surface-foreground shadow-surface min-w-0 rounded-2xl rounded-tl-sm px-3.5 py-2.5',
          fresh && 'agent-message-receive',
        )}
      >
        <Reply text={message.text} />
      </div>
      <span className="text-muted mt-1 shrink-0 transition-opacity duration-100 group-focus-within/reply:opacity-100! group-hover/reply:opacity-100! motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)_and_(forced-colors:none)]:opacity-0">
        <CopyButton compact label="复制回复" value={message.text} />
      </span>
    </article>
  );
}

export function Timeline({
  history,
  openTask,
  state,
  bot,
  config,
  inspect,
}: {
  history: ReturnType<typeof useMessages>;
  openTask: (runId: string) => void;
  state: AgentDetail;
  bot: AgentBot;
  config: AgentConfig;
  inspect: Inspect;
}) {
  const rows = timeline(history, state);
  const available = new Set(state.runs.map((run) => run.id));
  return (
    <>
      {rows.map((row, index) => {
        if (row.kind === 'approval')
          return (
            <ApprovalRow key={row.item.id} action={row.item} config={config} inspect={inspect} />
          );
        if (row.kind === 'problem')
          return (
            <Link
              key={row.item.id}
              to="/admin/problems/$problemId"
              params={{ problemId: row.problemId }}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: 'outline', className: 'justify-self-start' })}
            >
              打开题目
              <ArrowUpRight aria-hidden />
            </Link>
          );
        if (row.kind === 'artifact')
          return <ArtifactRow key={row.item.id} item={row.item} inspect={inspect} />;
        const previous = rows[index - 1];
        const created = new Date(row.item.createdAt);
        const showTime = timeBreak(created, previous?.item.createdAt);
        return (
          <Fragment
            key={
              row.item.role === 'USER' && row.item.clientMessageId
                ? 'out-' + row.item.clientMessageId
                : row.item.id
            }
          >
            {showTime && <MessageTime created={created} />}
            <Message
              message={row.item}
              openTask={
                row.item.role === 'SYSTEM' && row.item.runId && available.has(row.item.runId)
                  ? openTask
                  : undefined
              }
              history={history}
              config={config}
              bot={bot}
              attachment={state.artifacts.find((item) => item.id === row.item.artifactId)}
              inspect={inspect}
              continued={
                !showTime && previous?.kind === 'message' && previous.item.role === row.item.role
              }
            />
          </Fragment>
        );
      })}
    </>
  );
}
