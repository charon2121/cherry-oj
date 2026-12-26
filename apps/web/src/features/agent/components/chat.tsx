import { Button, cn, Form, Spinner, TextArea, Tooltip, Typography } from '@heroui/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Files, ListChecks, Plug, Square, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { RequestState } from '@/components/request-state';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot, AgentConfig, AgentDetail } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, canKeepChat } from '../api/agent-api';
import { type Composers, refreshChat, useChat, useMessages } from '../hooks/use-chat';
import { BotMark } from './bot-mark';
import { ChatActivity, type Inspector } from './inspector';
import { Review } from './review';
import { Timeline } from './timeline';

type Props = {
  id: string;
  bot: AgentBot;
  config: AgentConfig;
  composers: Composers;
  onConfigure: () => void;
};

export function Chat(props: Props) {
  const feed = useChat(props.id);
  if (
    (feed.detail.isError && (!feed.detail.data || !canKeepChat(feed.detail.error))) ||
    feed.status === 'blocked'
  ) {
    return (
      <RequestState
        size="page"
        variant="error"
        title="无法读取对话"
        action={
          <Button isPending={feed.detail.isFetching} onPress={() => void feed.retry()}>
            重试
          </Button>
        }
      >
        {feed.status === 'blocked'
          ? '请确认当前登录账号。'
          : apiErrorMessage(feed.detail.error, '对话加载失败。')}
      </RequestState>
    );
  }
  if (!feed.detail.data)
    return (
      <RequestState variant="loading" size="page" title="正在打开对话" progressLabel="加载消息" />
    );
  return <ChatView {...props} feed={feed} state={feed.detail.data} />;
}

function ChatView({
  id,
  bot,
  config,
  composers,
  onConfigure,
  state,
  feed,
}: Props & { state: AgentDetail; feed: ReturnType<typeof useChat> }) {
  const owner = useAdminId();
  const client = useQueryClient();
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
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [away, setAway] = useState(false);
  const more = useRef<{ height: number; top: number } | null>(null);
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
  }, [pendingKey, messages.length]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (more.current && !history.earlier.isPending) {
      el.scrollTop = more.current.top + el.scrollHeight - more.current.height;
      more.current = null;
    } else if (pinned.current) el.scrollTop = el.scrollHeight;
  }, [
    messages.length,
    state.conversation.revision,
    feed.streaming,
    unsent.length,
    history.earlier.isPending,
  ]);
  useLayoutEffect(() => {
    const field = area.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight + 2}px`;
  }, [draft.text]);

  function bottom() {
    pinned.current = true;
    setAway(false);
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }
  function submit() {
    if (!config.enabled || over || !draft.text.trim()) return;
    bottom();
    history.submit();
    area.current?.focus({ preventScroll: true });
  }
  function loadMore() {
    const el = scroller.current;
    if (!el || !messages[0]) return;
    more.current = { height: el.scrollHeight, top: el.scrollTop };
    history.earlier.mutate(messages[0].sequence);
  }
  const close = () => inspect(undefined);
  const activity = () => inspect({ type: 'activity', tab: 'tasks' });
  const running = state.runs.find((run) => run.status === 'RUNNING');
  return (
    <>
      <h1 className="sr-only">
        {bot.name} · {state.conversation.title}
      </h1>
      <div className={cn('relative min-h-0 flex-1', empty && 'flex flex-col justify-end')}>
        <div
          ref={scroller}
          className="h-full overflow-y-auto overscroll-contain"
          onScroll={(e) => {
            const el = e.currentTarget;
            pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 64;
            setAway(!pinned.current);
          }}
        >
          {empty ? (
            <div className="flex h-full min-h-fit flex-col items-center justify-center gap-4 py-6 text-center">
              <BotMark large avatar={bot.avatar} />
              <Typography type="h3" className="max-w-full wrap-anywhere">
                和 {bot.name} 聊聊
              </Typography>
            </div>
          ) : (
            <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-5 py-5 sm:py-8">
              {history.hasEarlier && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-self-center"
                  onPress={loadMore}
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
              {feed.streaming ? (
                <div className="flex items-start gap-3">
                  <BotMark avatar={bot.avatar} />
                  <div className="pt-2 text-sm leading-6 wrap-anywhere whitespace-pre-wrap">
                    {feed.streaming.text}
                  </div>
                </div>
              ) : (
                running && (
                  <div role="status" className="text-muted flex items-center gap-2 text-sm">
                    <Spinner size="sm" aria-hidden />
                    {bot.name} 正在处理
                  </div>
                )
              )}
            </div>
          )}
        </div>
        {away && (
          <div className="absolute inset-x-0 bottom-2 flex justify-center">
            <Button size="sm" variant="secondary" onPress={bottom}>
              <ArrowDown aria-hidden />
              回到最新
            </Button>
          </div>
        )}
      </div>

      <div className="mx-auto grid max-h-[55%] w-full max-w-3xl shrink-0 gap-2 overflow-y-auto px-1 pt-2 pb-3 sm:pb-6">
        {feed.detail.isRefetchError ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm">
            对话暂未同步
            <Button
              variant="secondary"
              size="sm"
              isPending={feed.detail.isFetching}
              onPress={() => void feed.retry()}
            >
              重新同步
            </Button>
          </div>
        ) : (
          feed.status === 'reconnecting' && (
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
          className="bg-surface text-surface-foreground shadow-surface border-separator has-[:focus-visible]:ring-focus grid min-w-0 gap-2 rounded-2xl border p-2 transition-colors has-[:focus-visible]:ring-2 motion-reduce:transition-none"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {attachment && (
            <div className="flex min-w-0 items-center gap-1 px-2">
              <Files className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 truncate text-sm">{attachment.title}</span>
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
            rows={2}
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
            placeholder={config.enabled ? '发送消息…' : ''}
            className="max-h-[24dvh] min-h-0 resize-none bg-transparent shadow-none focus:ring-0"
          />
          {over && (
            <Typography type="body-sm" className="text-danger-soft-foreground px-2" role="alert">
              每条消息最多 16,000 个字符。
            </Typography>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={config.enabled ? 'ghost' : 'secondary'}
              aria-label={config.model ? `模型连接，当前为 ${config.model}` : '设置模型连接'}
              onPress={onConfigure}
              className="min-w-0"
            >
              <Plug aria-hidden />
              <span
                className={cn(
                  'max-w-24 truncate sm:max-w-40',
                  (active.length > 0 || state.artifacts.length > 0) && 'max-sm:sr-only',
                )}
              >
                {config.model ?? '设置模型'}
              </span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant={offscreen.length ? 'secondary' : 'ghost'}
              aria-label={offscreen.length ? `对话详情，${offscreen.length} 项待审批` : '对话详情'}
              onPress={activity}
            >
              <ListChecks aria-hidden />
              {offscreen.length || active.length ? (
                <span>
                  {offscreen.length || active.length}
                  <span className="max-sm:sr-only">{offscreen.length ? ' 待审批' : ' 项任务'}</span>
                </span>
              ) : (
                '详情'
              )}
            </Button>
            {state.artifacts.length > 0 && (
              <Tooltip delay={400}>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  isIconOnly
                  aria-label="附加产物"
                  onPress={() => inspect({ type: 'activity', tab: 'artifacts' })}
                >
                  <Files aria-hidden />
                </Button>
                <Tooltip.Content>附加产物</Tooltip.Content>
              </Tooltip>
            )}
            <div className="ml-auto flex items-center gap-1">
              {active.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onPress={() => (active.length === 1 ? stop.mutate(active[0]!.id) : activity())}
                  isPending={stop.isPending}
                  aria-label={active.length === 1 ? '停止任务' : '选择要停止的任务'}
                >
                  <Square aria-hidden />
                  <span className="max-sm:sr-only">停止</span>
                </Button>
              )}
              <Button
                type="submit"
                aria-label="发送消息"
                isIconOnly
                isDisabled={!config.enabled || !draft.text.trim() || over}
              >
                <ArrowUp aria-hidden />
              </Button>
            </div>
          </div>
        </Form>
      </div>
      {inspector?.type === 'activity' && (
        <ChatActivity
          state={state}
          bot={bot}
          tab={inspector.tab}
          config={config}
          inspect={inspect}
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
