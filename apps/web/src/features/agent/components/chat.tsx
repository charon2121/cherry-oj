import { Button, cn, Form, TextArea, Tooltip, Typography } from '@heroui/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, Files, ListChecks, Paperclip, Send, Square, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { RequestState } from '@/components/request-state';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentConfig, AgentDetail } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, canKeepChat } from '../api/agent-api';
import type { ConnectionState } from '../api/events';
import { type Composers, refreshChat, useChat, useMessages } from '../hooks/use-chat';
import { useChatScroll } from '../hooks/use-chat-scroll';
import { useReadReceipt } from '../hooks/use-contacts';
import { BotMark } from './bot-mark';
import { ChatHeader, type HeaderProps } from './contacts';
import { ChatActivity, type Inspector } from './inspector';
import { Review } from './review';
import { Timeline } from './timeline';

type Props = Omit<HeaderProps, 'model'> & {
  config: AgentConfig;
  composers: Composers;
  connection: ConnectionState;
};

export function Chat(props: Props) {
  const feed = useChat(props.contact.id);
  const header = <ChatHeader {...props} model={props.config.model} />;
  if (feed.isError && (!feed.data || !canKeepChat(feed.error))) {
    return (
      <>
        {' '}
        {header}
        <RequestState
          size="page"
          variant="error"
          title="无法读取对话"
          action={
            <Button isPending={feed.isFetching} onPress={() => void feed.refetch()}>
              重试
            </Button>
          }
        >
          {apiErrorMessage(feed.error, '对话加载失败。')}
        </RequestState>
      </>
    );
  }
  if (!feed.data)
    return (
      <>
        {' '}
        {header}
        <RequestState variant="loading" size="page" title="正在打开对话" progressLabel="加载消息" />
      </>
    );
  return <ChatView {...props} feed={feed} state={feed.data} />;
}

function ChatView({
  contact,
  edit,
  back,
  configure,
  config,
  composers,
  state,
  connection,
  feed,
}: Props & { state: AgentDetail; feed: ReturnType<typeof useChat> }) {
  const owner = useAdminId();
  const client = useQueryClient();
  const { id, bot } = contact;
  const history = useMessages(id, state, composers);
  const { draft, change, messages, unsent } = history;
  const [inspector, inspect] = useState<Inspector>();
  const pending = state.actions.filter((a) => a.status === 'PENDING');
  const active = state.runs.filter(
    (r) =>
      (r.status === 'READY' || r.status === 'RUNNING' || r.status === 'WAITING') && !r.parentId,
  );
  const stop = useMutation({
    mutationFn: (run: string) => agentApi.stop(owner, id, run),
    onSuccess: () => refreshChat(client, owner, id),
  });
  const empty = !messages.length && !unsent.length;
  const area = useRef<HTMLTextAreaElement>(null);
  const scroll = useChatScroll(history, state.conversation.revision);
  const { scroller } = scroll;
  useReadReceipt(state, scroller, scroll.away);
  const attachment = state.artifacts.find((artifact) => artifact.id === draft.artifactId);
  const over = [...draft.text].length > 16000;
  const [visiblePending, setVisiblePending] = useState(new Set<string>());
  const pendingKey = pending.map((a) => a.id).join(',');
  const offscreen = pending.filter((item) => !visiblePending.has(item.id));
  useEffect(() => {
    const root = scroller.current;
    if (!root || !pendingKey) return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const operation = entry.target.getAttribute('data-pending-operation');
          if (!operation) continue;
          if (entry.intersectionRatio >= 0.5) visible.add(operation);
          else visible.delete(operation);
        }
        setVisiblePending(new Set(visible));
      },
      { root, threshold: 0.5 },
    );
    root.querySelectorAll('[data-pending-operation]').forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [pendingKey, messages.length, scroller]);

  useLayoutEffect(() => {
    const field = area.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight + 2}px`;
  }, [draft.text]);

  function submit() {
    if (!config.enabled || over || !draft.text.trim()) return;
    scroll.jump();
    history.submit();
    area.current?.focus({ preventScroll: true });
  }
  const close = () => inspect(undefined);
  const activity = () => inspect({ type: 'activity', tab: 'tasks' });
  const typing = active.some((run) => run.status === 'RUNNING');
  const working = active.some((run) => !pending.some((action) => action.runId === run.id));
  const showActivity = config.enabled && connection === 'live' && !feed.isRefetchError && working;
  return (
    <>
      <ChatHeader
        contact={contact}
        edit={edit}
        configure={configure}
        back={back}
        model={config.model}
        activity={showActivity ? (typing ? '正在输入…' : '任务进行中') : ''}
        stop={
          showActivity && (
            <Tooltip delay={400}>
              <Button
                variant="ghost"
                isIconOnly
                onPress={() => {
                  const [only] = active;
                  if (only && active.length === 1) stop.mutate(only.id);
                  else activity();
                }}
                isPending={stop.isPending}
                aria-label={active.length === 1 ? '停止任务' : '选择要停止的任务'}
              >
                <Square aria-hidden />
              </Button>
              <Tooltip.Content>
                {active.length === 1 ? '停止任务' : '选择要停止的任务'}
              </Tooltip.Content>
            </Tooltip>
          )
        }
      />
      <h1 className="sr-only">{bot.name}</h1>
      <div className={cn('relative min-h-0 flex-1', empty && 'flex flex-col justify-end')}>
        <div
          ref={scroller}
          className="h-full overflow-y-auto overscroll-contain [overflow-anchor:none]"
          onScroll={scroll.onScroll}
        >
          {empty ? (
            <div className="flex h-full min-h-fit flex-col items-center justify-center gap-4 py-6 text-center">
              <BotMark large avatar={bot.avatar} avatarFileId={bot.avatarFileId} />
              <Typography type="h3" className="max-w-full wrap-anywhere">
                和 {bot.name} 聊聊
              </Typography>
            </div>
          ) : (
            <div
              role="log"
              aria-label="聊天记录"
              className="mx-auto grid w-full max-w-4xl grid-cols-[minmax(0,1fr)] gap-3 px-3 py-4 sm:px-6 sm:py-6"
            >
              {history.hasEarlier && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-self-center"
                  onPress={scroll.loadMore}
                  isPending={history.earlier.isPending}
                >
                  加载更早的消息
                </Button>
              )}
              {history.earlier.isError && (
                <ErrorNotice
                  message={apiErrorMessage(history.earlier.error, '无法读取之前的消息。')}
                />
              )}
              <Timeline
                state={state}
                history={history}
                config={config}
                bot={bot}
                inspect={inspect}
              />
            </div>
          )}
        </div>
        {scroll.away && (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
            <Button
              size="sm"
              variant="secondary"
              className="shadow-overlay pointer-events-auto"
              onPress={() => scroll.jump(scroll.firstUnread?.sequence)}
            >
              <ArrowDown aria-hidden />
              {scroll.firstUnread ? '有新消息' : '回到最新'}
            </Button>
          </div>
        )}
      </div>

      <div className="mx-auto grid max-h-[55%] w-full max-w-4xl shrink-0 gap-2 overflow-y-auto px-3 pt-2 pb-3 sm:px-6 sm:pb-6">
        {feed.isRefetchError ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm">
            对话暂未同步
            <Button
              variant="secondary"
              size="sm"
              isPending={feed.isFetching}
              onPress={() => void feed.refetch()}
            >
              重新同步
            </Button>
          </div>
        ) : (
          connection === 'reconnecting' && (
            <Typography type="body-sm" color="muted" role="status">
              正在重新连接，后台任务会继续运行。
            </Typography>
          )
        )}
        {stop.isError && <ErrorNotice message={apiErrorMessage(stop.error, '无法停止任务。')} />}
        {!config.enabled && (
          <Typography type="body-sm" color="muted" role="status">
            {!config.tasksEnabled
              ? '任务服务未启用，暂时无法发送消息。'
              : config.hasApiKey
                ? '无法读取已保存的 API Key，请在模型连接中重新填写。'
                : '设置模型连接后即可发送消息。'}
          </Typography>
        )}
        <Form
          className="bg-field text-field-foreground shadow-field border-separator has-[textarea:focus-visible]:border-focus flex min-w-0 items-end gap-1 rounded-2xl border p-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Tooltip delay={400}>
            <Button
              type="button"
              variant={offscreen.length ? 'secondary' : 'ghost'}
              isIconOnly={!offscreen.length}
              aria-label={offscreen.length ? `对话详情，${offscreen.length} 项待审批` : '对话详情'}
              onPress={activity}
            >
              <ListChecks aria-hidden />
              {offscreen.length > 0 && (
                <span>
                  {offscreen.length}
                  <span className="max-sm:sr-only"> 待审批</span>
                </span>
              )}
            </Button>
            <Tooltip.Content>对话详情</Tooltip.Content>
          </Tooltip>
          {state.artifacts.length > 0 && (
            <Tooltip delay={400}>
              <Button
                type="button"
                variant="ghost"
                isIconOnly
                aria-label="附加产物"
                onPress={() => inspect({ type: 'activity', tab: 'artifacts' })}
              >
                <Paperclip aria-hidden />
              </Button>
              <Tooltip.Content>附加产物</Tooltip.Content>
            </Tooltip>
          )}
          <div className="min-w-0 flex-1">
            {attachment && (
              <div className="bg-surface-secondary text-surface-secondary-foreground mb-1 flex min-w-0 items-center gap-1 rounded-lg pl-2">
                <Files className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">{attachment.title}</span>
                <Button
                  type="button"
                  variant="ghost"
                  isIconOnly
                  size="sm"
                  aria-label="移除附件"
                  onPress={() => change({ text: draft.text })}
                >
                  <X aria-hidden />
                </Button>
              </div>
            )}
            <TextArea
              ref={area}
              aria-label="消息"
              rows={1}
              fullWidth
              disabled={!config.enabled}
              value={draft.text}
              onChange={(event) => change({ ...draft, text: event.target.value })}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing &&
                  event.keyCode !== 229
                ) {
                  event.preventDefault();
                  if (!event.repeat) submit();
                }
              }}
              placeholder={config.enabled ? '发消息…' : ''}
              className="block max-h-[24dvh] min-h-0 resize-none bg-transparent shadow-none focus:ring-0"
            />
          </div>
          <Button
            type="submit"
            aria-label="发送消息"
            isIconOnly
            isDisabled={!config.enabled || !draft.text.trim() || over}
          >
            <Send aria-hidden />
          </Button>
        </Form>
        {over && (
          <Typography type="body-sm" className="text-danger-soft-foreground px-2" role="alert">
            每条消息最多 16,000 个字符。
          </Typography>
        )}
      </div>
      {inspector?.type === 'activity' && (
        <ChatActivity
          state={state}
          bot={bot}
          tab={inspector.tab}
          config={config}
          close={close}
          stop={(run) => stop.mutate(run)}
          stopping={stop.isPending}
          attach={(artifactId) => {
            change({ ...draft, artifactId });
            close();
          }}
        />
      )}
      {inspector && inspector.type !== 'activity' && (
        <Review
          target={inspector}
          state={state}
          config={config}
          close={close}
          attach={(artifactId) => {
            change({ ...draft, artifactId });
            close();
          }}
        />
      )}
    </>
  );
}
