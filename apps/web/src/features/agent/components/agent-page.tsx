import { AlertDialog, Button, cn, Toast, Typography } from '@heroui/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { RequestState } from '@/components/request-state';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { useMediaQuery } from '@/lib/use-media-query';

import { agentQueries, canKeepChat } from '../api/agent-api';
import { useComposers } from '../hooks/use-chat';
import { useContactFeed } from '../hooks/use-contacts';
import { type BotAction, BotActionDialog, type BotOperation } from './bot-actions';
import { BotEditor } from './bot-editor';
import { BotMark } from './bot-mark';
import { chatConfig, modelFor } from './bot-model';
import { Chat } from './chat';
import { ConnectionButton, type Contact, Contacts, matchesSearch } from './contacts';
import { ModelConnection } from './model-connection';

type Selection = (chat: string | undefined, replace?: boolean) => void;
type Panel = { type: 'edit' | 'model'; bot: AgentBot } | { type: 'create' };
type Manager = { onCreated?: (id: string) => void; repairId?: string };

const contactsKey = 'cherry-oj.agent.compact-contacts';
function compactPreference() {
  try {
    return localStorage.getItem(contactsKey) === 'true';
  } catch {
    return false;
  }
}

function FirstContact({
  create,
  configure,
  model,
}: {
  create: () => void;
  configure: () => void;
  model: string | null;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4 sm:px-8">
      <div className="my-auto grid justify-items-center gap-5 py-6 text-center">
        <div className="relative isolate flex items-center justify-center py-3">
          <span
            aria-hidden
            className="bg-accent/10 absolute -inset-x-10 -inset-y-8 -z-10 rounded-full blur-3xl"
          />
          <span className="-mr-1 -rotate-12">
            <BotMark avatar="BOOK" />
          </span>
          <span className="z-10 -translate-y-2">
            <BotMark avatar="BOT" large />
          </span>
          <span className="-ml-1 rotate-12">
            <BotMark avatar="CODE" />
          </span>
        </div>
        <Typography type="h3">{model ? '创建你的第一个 Bot' : '接入你的模型'}</Typography>
        <Typography type="body-sm" color="muted" className="max-w-sm">
          {model
            ? '只需填写名称，默认协作，公开题面编辑关闭。'
            : '添加模型需要服务地址、模型 ID 和 API Key。保存不会调用模型，密钥不会回显。'}
        </Typography>
        <div className="flex flex-wrap justify-center gap-2">
          <ConnectionButton model={model} configure={configure} empty />
          <Button variant={model ? 'primary' : 'secondary'} onPress={create}>
            <Plus aria-hidden />
            创建 Bot
          </Button>
        </div>
      </div>
    </div>
  );
}

export function AgentPage({ chatId, select }: { chatId: string | undefined; select: Selection }) {
  const owner = useAdminId();
  const client = useQueryClient();
  const config = useQuery(agentQueries.config(owner));
  const bots = useQuery(agentQueries.bots(owner));
  const chats = useQuery(agentQueries.chats(owner));
  const composers = useComposers();
  const atRisk =
    bots.data?.items.filter(({ conversationId: id }) => {
      const draft = composers.drafts[id];
      return (
        draft?.text.trim() ||
        draft?.artifactId ||
        composers.pending.some(
          (m) =>
            m.chat === id &&
            !client
              .getQueryData(agentQueries.detail(owner, id).queryKey)
              ?.messages.some((saved) => saved.clientMessageId === m.request.clientMessageId),
        )
      );
    }) ?? [];
  const dirty = atRisk.length > 0;
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && current.pathname !== next.pathname,
    enableBeforeUnload: dirty,
    withResolver: true,
    disabled: !dirty,
  });
  const [panel, setPanel] = useState<Panel>();
  const [operation, setOperation] = useState<BotOperation>();
  const [manager, setManager] = useState<Manager>();
  const wide = useMediaQuery('(min-width: 60rem)');
  const [search, setSearch] = useState('');
  const [compactPreferenceEnabled, setCompact] = useState(compactPreference);
  const compact = wide && compactPreferenceEnabled;
  function toggleContacts() {
    setSearch('');
    setCompact(!compact);
    try {
      localStorage.setItem(contactsKey, String(!compact));
    } catch {
      // 禁用存储时仅在当前页面保留。
    }
  }
  const people = bots.data?.items;
  const byChat = new Map(people?.map((bot) => [bot.conversationId, bot]));
  const first = chats.data?.items.find((chat) => byChat.has(chat.id))?.id;
  const currentId = chatId ?? (wide ? first : undefined);
  const feed = useContactFeed(currentId);
  useEffect(() => {
    if (wide && !chatId && first) select(first, true);
  }, [wide, chatId, first, select]);
  // 清空聊天会更换会话编号。无论操作来自本页还是其他窗口，都不能把附件、重试或草稿带进新聊天。
  const previous = useRef(people);
  const retire = useEffectEvent((bot: AgentBot) => {
    composers.forget(bot.conversationId);
    if (panel && panel.type !== 'create' && panel.bot.conversationId === bot.conversationId) {
      setPanel(undefined);
      // 连接管理可以继续编辑，新增模型不能再回填已失效的 Bot 设置。
      if (manager?.onCreated) setManager({});
    }
    if (currentId !== bot.conversationId) return;
    const replacement = people?.find((entry) => entry.id === bot.id);
    const next = chats.data?.items.find((chat) => {
      const person = byChat.get(chat.id);
      return person && (compact || matchesSearch(person, search));
    });
    if (!replacement && !next) setSearch('');
    select(replacement?.conversationId ?? (wide ? next?.id : undefined), true);
  });
  useEffect(() => {
    if (!people) return;
    const live = new Set(people.map((bot) => bot.conversationId));
    for (const bot of previous.current ?? []) {
      if (!live.has(bot.conversationId)) retire(bot);
    }
    previous.current = people;
  }, [people]);
  function refresh() {
    void config.refetch();
    void bots.refetch();
    void chats.refetch();
  }
  const failure = [config, bots, chats].find(
    (q) => q.error && (!q.data || !canKeepChat(q.error)),
  )?.error;
  if (feed.status === 'blocked')
    return (
      <RequestState
        live="assertive"
        size="page"
        variant="error"
        title="无法读取联系人"
        action={
          <Button
            onPress={() => {
              refresh();
              feed.retry();
            }}
          >
            重试
          </Button>
        }
      >
        请确认当前登录账号。
      </RequestState>
    );
  if (failure)
    return (
      <RequestState
        live="assertive"
        size="page"
        variant="error"
        title="无法加载 AI 助手"
        action={<Button onPress={refresh}>重试</Button>}
      >
        {apiErrorMessage(failure, '请稍后重试。')}
      </RequestState>
    );
  if (!config.data || !bots.data || !chats.data)
    return (
      <RequestState
        variant="loading"
        size="page"
        title="正在加载 AI 助手"
        progressLabel="正在获取联系人"
      />
    );

  const all = bots.data.items;
  const directory = config.data;
  const defaultName = modelFor(directory, null)?.name ?? null;
  const history = new Map(chats.data.items.map((c) => [c.id, c]));
  const order = new Map(chats.data.items.map((c, index) => [c.id, index]));
  const contacts: Contact[] = all.map((bot) => {
    const id = bot.conversationId;
    const entry = history.get(id);
    const draft = composers.drafts[id];
    const failed = composers.pending.some((message) => message.chat === id && message.failure);
    const preview =
      entry?.lastMessage
        ?.split('\n')
        .find((line) => line.trim())
        ?.trim()
        .replace(/^#{1,6}\s+/, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1') || (bot.enabled ? '发起聊天' : '暂无消息');
    return {
      bot,
      id,
      draft: !!(draft?.text.trim() || draft?.artifactId || failed),
      preview: failed
        ? '消息发送失败'
        : id !== currentId && (draft?.text.trim() || draft?.artifactId)
          ? `[草稿] ${draft.text.trim() || '已附加产物'}`
          : preview,
      date: entry?.lastMessageAt ?? null,
      unread: entry?.unreadCount ?? 0,
      stale: feed.status !== 'live' || chats.isRefetchError,
      working:
        !!entry?.active &&
        !entry.needsApproval &&
        feed.status === 'live' &&
        !chats.isRefetchError &&
        chatConfig(directory, bot).enabled,
      needsApproval: bot.enabled && !!entry?.needsApproval,
    };
  });
  contacts.sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1));
  const current = contacts.find((item) => item.id === currentId);
  const close = () => setPanel(undefined);
  function manage(bot: AgentBot, kind: BotAction) {
    setOperation({ kind, bot, revision: history.get(bot.conversationId)?.revision });
  }
  const target = operation && byChat.get(operation.bot.conversationId);
  const changed =
    !!operation &&
    (target?.version !== operation.bot.version ||
      ((operation.kind === 'clear' || operation.kind === 'delete') &&
        (operation.revision === undefined ||
          operation.revision !== history.get(operation.bot.conversationId)?.revision)));
  async function saved(value: AgentBot | null) {
    const id = value?.id ?? operation?.bot.id;
    if (!id) return;
    const adding = operation?.kind === 'copy' || panel?.type === 'create';
    const key = agentQueries.bots(owner).queryKey;
    await client.cancelQueries({ queryKey: key });
    const fresh = client.setQueryData(key, (old) => {
      if (!old) return old;
      const known = old.items.find((person) => person.id === id);
      // 其他窗口的清空或删除可能先通过推送到达。旧响应不能把原聊天写回来。
      if ((!known && !adding) || (known && value && known.version > value.version)) return old;
      const others = old.items.filter((person) => person.id !== id);
      return { items: value ? [value, ...others] : others };
    });
    setOperation((active) => (active === operation ? undefined : active));
    setPanel((active) => (active === panel ? undefined : active));
    const person = fresh?.items.find((entry) => entry.id === id);
    if (adding && person) {
      setSearch('');
      select(person.conversationId);
    }
    void client.invalidateQueries({ queryKey: key });
    void client.invalidateQueries({ queryKey: agentQueries.chats(owner).queryKey });
    if (person && person.conversationId === currentId)
      void client.invalidateQueries({
        queryKey: agentQueries.detail(owner, currentId).queryKey,
      });
  }
  function refreshWork() {
    void client.invalidateQueries({ queryKey: agentQueries.chats(owner).queryKey });
    if (currentId)
      void client.invalidateQueries({ queryKey: agentQueries.detail(owner, currentId).queryKey });
  }
  const create = () => setPanel({ type: 'create' });
  const configure = () => setManager({});
  const back = () => select(undefined, true);
  return (
    <section
      data-agent-workspace
      aria-label="AI 助手"
      className="flex h-full min-h-0 min-w-0 flex-col"
    >
      <Toast.Provider placement="top" />
      {(bots.isRefetchError || chats.isRefetchError || config.isRefetchError) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm"
        >
          联系人暂未同步
          <Button size="sm" variant="secondary" onPress={refresh}>
            更新列表
          </Button>
        </div>
      )}
      {!all.length ? (
        <FirstContact configure={configure} model={defaultName} create={create} />
      ) : (
        <div
          className={cn(
            'grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] min-[60rem]:motion-safe:transition-[grid-template-columns] min-[60rem]:motion-safe:duration-200',
            compact
              ? 'min-[60rem]:grid-cols-[5rem_minmax(0,1fr)]'
              : 'min-[60rem]:grid-cols-[clamp(17rem,23vw,21rem)_minmax(0,1fr)]',
          )}
        >
          <Contacts
            contacts={contacts}
            onAction={manage}
            search={compact ? '' : search}
            compact={compact}
            toggle={wide ? toggleContacts : undefined}
            setSearch={setSearch}
            current={currentId}
            hidden={!wide && !!currentId}
            create={create}
            configure={configure}
            model={defaultName}
          />
          {current ? (
            <div className="flex min-h-0 min-w-0 flex-col">
              <Chat
                key={current.id}
                contact={current}
                onEnable={() => manage(current.bot, 'enable')}
                back={wide ? undefined : back}
                configure={configure}
                repair={() => {
                  const selected = modelFor(directory, current.bot.connectionId);
                  if (selected) setManager({ repairId: selected.id });
                  else setPanel({ type: 'model', bot: current.bot });
                }}
                edit={() => setPanel({ type: 'edit', bot: current.bot })}
                pickModel={() => setPanel({ type: 'model', bot: current.bot })}
                config={chatConfig(directory, current.bot)}
                composers={composers}
                connection={feed.status}
              />
            </div>
          ) : currentId ? (
            <RequestState
              variant="error"
              size="page"
              title="找不到这位联系人"
              action={<Button onPress={back}>返回联系人</Button>}
            />
          ) : null}
        </div>
      )}
      {panel && (
        <BotEditor
          {...(panel.type !== 'create' ? { initial: panel.bot } : {})}
          config={config.data}
          modelOnly={panel.type === 'model'}
          onConfigure={(onCreated) => setManager({ onCreated })}
          onSaved={saved}
          onAction={manage}
          onClose={close}
        />
      )}
      {operation && (
        <BotActionDialog
          operation={operation}
          changed={changed}
          hasDraft={atRisk.some((bot) => bot.id === operation.bot.id)}
          onCancel={() => setOperation(undefined)}
          onSaved={saved}
          onRefresh={refresh}
        />
      )}
      {manager && (
        <ModelConnection
          config={config.data}
          bots={all}
          {...(current && panel?.type !== 'create' && { currentBot: current.bot })}
          {...manager}
          onAddressChange={refreshWork}
          onClose={() => setManager(undefined)}
        />
      )}
      {blocker.status === 'blocked' && (
        <AlertDialog.Backdrop
          isOpen
          onOpenChange={(open) => {
            if (!open) blocker.reset();
          }}
        >
          <AlertDialog.Container size="sm">
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Heading>离开并放弃未发送内容？</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p className="wrap-anywhere">
                  「{atRisk.map((b) => b.name).join('、')}
                  」的草稿、附件或未确认消息仅保留在当前页面。离开不会停止已受理的任务。
                </p>
              </AlertDialog.Body>
              <AlertDialog.Footer className="flex-wrap">
                <Button slot="close" variant="tertiary">
                  留下检查
                </Button>
                <Button variant="danger" onPress={blocker.proceed}>
                  放弃并离开
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      )}
    </section>
  );
}
