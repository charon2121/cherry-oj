import { AlertDialog, Badge, Button, cn, Form, TextArea, Tooltip, Typography } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, Files, ListChecks, Paperclip, Send, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { RequestState } from '@/components/request-state';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentArtifact, AgentConfig, AgentDetail } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries, canKeepChat } from '../api/agent-api';
import type { ConnectionState } from '../api/events';
import { reference, referenceHint } from '../artifact-reference';
import { type Composers, refreshChat, useChat, useMessages } from '../hooks/use-chat';
import { useChatScroll, useComposerSize } from '../hooks/use-chat-scroll';
import { useReadReceipt } from '../hooks/use-contacts';
import { activityLabel, hasVerifiedDelivery, isActive } from '../run-state';
import { BotMark } from './bot-mark';
import { ChatHeader, type HeaderProps } from './chat-header';
import { ChatActivity, type Inspector } from './inspector';
import { Review } from './review';
import { Timeline } from './timeline';

type Props = Omit<HeaderProps, 'model'> & {
  onEnable: () => void;
  repair: () => void;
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
        {header}
        <RequestState variant="loading" size="page" title="正在打开对话" progressLabel="加载消息" />
      </>
    );
  return <ChatView {...props} feed={feed} state={feed.data} />;
}

function ChatView({
  contact,
  onEnable,
  repair,
  edit,
  pickModel,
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
  const pending = state.actions.filter((a) => bot.enabled && a.status === 'PENDING');
  const active = state.runs.filter((r) => bot.enabled && isActive(r) && !r.parentId);
  const stop = useMutation({
    networkMode: 'always',
    mutationFn: (run: string) => agentApi.stop(owner, id, run),
    onSuccess: () => refreshChat(client, owner, id),
  });
  const example =
    config.enabled &&
    bot.tools.includes('catalog_statistics') &&
    config.tools.some((t) => t.name === 'catalog_statistics')
      ? '查看题库难度分布'
      : undefined;
  const empty = !messages.length && !unsent.length;
  const area = useRef<HTMLTextAreaElement>(null);
  const scroll = useChatScroll(history, state.conversation.revision);
  const { scroller } = scroll;
  useReadReceipt(state, scroller, scroll.away);
  const attachment = state.artifacts.find((artifact) => artifact.id === draft.artifactId);
  const [replacement, replace] = useState<AgentArtifact>();
  const [refocus, focusAfterClose] = useState(false);
  const content = useQuery({
    ...agentQueries.artifact(owner, id, attachment?.id ?? ''),
    enabled: !!attachment,
  });
  const missing =
    !!draft.artifactId &&
    (!attachment || content.isError || content.data?.artifact.id !== attachment.id);
  const hint =
    content.data && !missing
      ? referenceHint(
          content.data.content,
          bot.tools.includes('artifact_read') &&
            config.tools.some((t) => t.name === 'artifact_read'),
        )
      : '';
  useEffect(() => {
    if (!refocus || inspector) return;
    const frame = requestAnimationFrame(() => {
      const field = area.current;
      if (field) {
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
        field.scrollTop = field.scrollHeight;
      }
      focusAfterClose(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [refocus, inspector]);
  function attach(artifactId: string) {
    const next = state.artifacts.find((item) => item.id === artifactId);
    if (!next) return;
    if (attachment && attachment.id !== artifactId && !replacement) {
      replace(next);
      return;
    }
    change({ ...draft, artifactId });
    replace(undefined);
    inspect(undefined);
    focusAfterClose(true);
  }
  function fillRevision(problemId: string) {
    const request = '请为题目 ' + problemId + ' 提供修订建议，先不要写入。';
    change({ ...draft, text: draft.text ? draft.text + '\n' + request : request });
    inspect(undefined);
    focusAfterClose(true);
  }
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

  useComposerSize(area, draft.text);

  function submit() {
    if (!config.enabled || missing || over || !draft.text.trim()) return;
    scroll.jump();
    history.submit();
    area.current?.focus({ preventScroll: true });
  }
  const close = () => inspect(undefined);
  const activity = () => inspect({ type: 'activity', tab: 'tasks' });
  const synchronized = connection === 'live' && !feed.isRefetchError;
  const latest = messages.at(-1)?.runId;
  const latestRun = state.runs.find((run) => run.id === latest);
  const failed =
    synchronized && !pending.length && latest && !hasVerifiedDelivery(latestRun)
      ? state.actions.filter((action) => action.runId === latest && action.status === 'FAILED')
          .length
      : 0;
  const detailsLabel = offscreen.length
    ? `对话详情，${offscreen.length} 项待审批`
    : failed
      ? `对话详情，最近一轮有 ${failed} 次操作未完成`
      : '对话详情';
  const direct = synchronized && active.length === 1;
  const stopLabel = !synchronized ? '查看上次的任务' : direct ? '停止任务' : '选择要停止的任务';
  const target = state.runs.find((run) => run.id === stop.variables);
  const uncertain = stop.isError && target && isActive(target);
  const recovery = (uncertain || !synchronized) && (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 text-sm wrap-anywhere"
    >
      <span className="min-w-0 flex-1">
        {uncertain
          ? `「${target.objective}」停止结果尚未确认。请重新同步后核对。`
          : feed.isRefetchError
            ? '对话暂未同步'
            : '正在重新连接，以下为上次读取的状态。'}
      </span>
      <Button
        variant="secondary"
        size="sm"
        isPending={feed.isFetching}
        onPress={() => {
          void feed.refetch().then((result) => {
            if (result.isSuccess) stop.reset();
          });
        }}
      >
        重新同步
      </Button>
    </div>
  );
  const activityText = activityLabel(active, pending);
  return (
    <>
      <ChatHeader
        contact={{
          ...contact,
          needsApproval: pending.length > 0,
          working: synchronized && active.length > 0 && !pending.length && config.enabled,
        }}
        edit={edit}
        pickModel={pickModel}
        configure={configure}
        back={back}
        model={config.model}
        activity={activityText}
        unsynced={!synchronized}
        details={
          <Badge.Anchor>
            <Tooltip delay={350}>
              <Button
                variant="ghost"
                isIconOnly={!!back}
                size={back ? 'md' : 'sm'}
                aria-label={detailsLabel}
                onPress={activity}
              >
                <ListChecks aria-hidden />
                {!back && '对话详情'}
              </Button>
              <Tooltip.Content>{detailsLabel}</Tooltip.Content>
            </Tooltip>
            {(offscreen.length > 0 || failed > 0) && (
              <Badge
                aria-hidden
                color={failed ? 'danger' : 'warning'}
                size="sm"
                className="pointer-events-none"
              >
                {offscreen.length || failed}
              </Badge>
            )}
          </Badge.Anchor>
        }
        stop={
          active.length > 0 && (
            <Tooltip delay={400}>
              <Button
                variant="ghost"
                isIconOnly
                onPress={() => {
                  const [only] = active;
                  if (only && direct && !uncertain) stop.mutate(only.id);
                  else activity();
                }}
                isPending={stop.isPending}
                aria-label={stopLabel}
              >
                <Square aria-hidden />
              </Button>
              <Tooltip.Content>{stopLabel}</Tooltip.Content>
            </Tooltip>
          )
        }
      />

      <div className="flex min-h-0 flex-1 flex-col">
        <div
          ref={scroller}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
          onScroll={scroll.onScroll}
        >
          {empty ? (
            <div className="flex h-full min-h-fit flex-col items-center justify-center gap-4 py-6 text-center">
              <BotMark large avatar={bot.avatar} avatarFileId={bot.avatarFileId} />
              <Typography type="h3" className="max-w-full wrap-anywhere">
                {bot.enabled ? `和 ${bot.name} 聊聊` : bot.name}
              </Typography>
              {example && !draft.text && !draft.artifactId && (
                <Button
                  variant="secondary"
                  aria-description="填入消息，确认后发送"
                  onPress={() => {
                    change({ text: example });
                    area.current?.focus();
                  }}
                >
                  {example}
                </Button>
              )}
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
                openTask={(runId) => inspect({ type: 'activity', tab: 'tasks', runId })}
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
          <div className="flex shrink-0 justify-center pt-1">
            <Button
              size="sm"
              variant="secondary"
              onPress={() => scroll.jump(scroll.firstUnread?.sequence)}
            >
              <ArrowDown aria-hidden />
              {scroll.firstUnread ? '有新消息' : '回到最新'}
            </Button>
          </div>
        )}
      </div>

      <div className="mx-auto grid max-h-[55%] w-full max-w-4xl shrink-0 gap-2 overflow-y-auto px-3 pt-2 pb-3 sm:px-6 sm:pb-6">
        {recovery}
        {!bot.enabled ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Typography type="body-sm" color="muted">
              提醒和订阅已暂停，聊天记录仍可查看。
            </Typography>
            <Button size="sm" variant="secondary" onPress={onEnable}>
              启用 Bot
            </Button>
          </div>
        ) : (
          !config.enabled && (
            <div className="flex flex-wrap items-center justify-between gap-1">
              <Typography type="body-sm" color="muted" role="status">
                {!config.tasksEnabled
                  ? '任务服务未启用，暂时无法发送消息。'
                  : config.hasApiKey
                    ? '无法读取已保存的 API Key，请在模型连接中重新填写。'
                    : '设置模型连接后即可发送消息。'}
              </Typography>
              {config.tasksEnabled && config.hasApiKey && (
                <Button size="sm" variant="secondary" onPress={repair}>
                  修复连接
                </Button>
              )}
            </div>
          )
        )}
        {draft.artifactId && (
          <div className="bg-surface-secondary text-surface-secondary-foreground grid min-w-0 gap-1 rounded-xl px-2 py-1">
            <div className="flex min-w-0 items-center gap-1">
              {attachment ? (
                <Button
                  size="sm"
                  className="min-w-0 flex-1 justify-start"
                  variant="ghost"
                  aria-label={`已附加 ${reference(attachment)}`}
                  onPress={() => inspect({ type: 'artifact', id: attachment.id })}
                >
                  <Files aria-hidden />
                  <span className="truncate">{attachment.title}</span>
                  <span className="text-muted shrink-0 text-xs">
                    {new Date(attachment.createdAt).toLocaleDateString()}
                  </span>
                </Button>
              ) : (
                <span className="flex-1 text-sm">原产物不可用，请移除或改选。</span>
              )}
              <Button
                variant="ghost"
                isIconOnly
                size="sm"
                aria-label="移除附件"
                onPress={() => {
                  change({ text: draft.text });
                  area.current?.focus();
                }}
              >
                <X aria-hidden />
              </Button>
            </div>
            {attachment && missing && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
                role="status"
              >
                {content.isPending ? (
                  '正在核对引用范围…'
                ) : (
                  <>
                    未能核对这份产物。
                    <Button
                      size="sm"
                      variant="secondary"
                      isPending={content.isFetching}
                      onPress={() => void content.refetch()}
                    >
                      重新读取
                    </Button>
                  </>
                )}
              </div>
            )}
            {hint && (
              <Typography
                type="body-sm"
                role="status"
                className="text-warning-soft-foreground px-2"
              >
                {hint}
              </Typography>
            )}
          </div>
        )}
        <Form
          className="bg-field text-field-foreground shadow-field border-separator has-[textarea:focus-visible]:border-focus flex min-w-0 items-end gap-1 rounded-2xl border p-1.5 max-sm:flex-wrap"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {bot.enabled && state.artifacts.length > 0 && (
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
          <div
            className={cn(
              'min-w-0 flex-1',
              draft.artifactId && 'max-sm:order-first max-sm:flex-none max-sm:basis-full',
            )}
          >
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
            className="ml-auto"
            isIconOnly
            isDisabled={!config.enabled || missing || !draft.text.trim() || over}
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
      {bot.enabled && replacement && attachment && (
        <AlertDialog.Backdrop
          isOpen
          onOpenChange={(open) => {
            if (!open) replace(undefined);
          }}
        >
          <AlertDialog.Container size="sm">
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Heading>替换已附加的产物？</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <div className="grid gap-2 wrap-anywhere">
                  <p>原附件 · {reference(attachment)}</p>
                  <p>改为 · {reference(replacement)}</p>
                  <p>保留已输入的消息。</p>
                </div>
              </AlertDialog.Body>
              <AlertDialog.Footer className="flex-wrap">
                <Button slot="close" variant="tertiary">
                  取消
                </Button>
                <Button onPress={() => attach(replacement.id)}>替换附件</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      )}
      {inspector?.type === 'activity' && (
        <ChatActivity
          state={state}
          bot={bot}
          tab={inspector.tab}
          runId={inspector.runId}
          config={config}
          close={close}
          stop={(run) => stop.mutate(run)}
          stopping={stop.isPending}
          unknownId={uncertain ? target.id : undefined}
          recovery={recovery}
          attach={attach}
          fillRevision={fillRevision}
        />
      )}
      {inspector && inspector.type !== 'activity' && (
        <Review
          bot={bot}
          target={inspector}
          state={state}
          config={config}
          close={close}
          attach={attach}
          fillRevision={fillRevision}
        />
      )}
    </>
  );
}
