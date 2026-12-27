import { Button, Toast, Typography } from '@heroui/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';

import { RequestState } from '@/components/request-state';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { useMediaQuery } from '@/lib/use-media-query';

import { agentQueries, canKeepChat } from '../api/agent-api';
import { useComposers } from '../hooks/use-chat';
import { useContactFeed } from '../hooks/use-contacts';
import { BotEditor } from './bot-editor';
import { BotMark } from './bot-mark';
import { Chat } from './chat';
import { ConnectionButton, type Contact, Contacts } from './contacts';
import { ModelConnection } from './model-connection';

type Selection = (chat: string | undefined, replace?: boolean) => void;
type Panel = { type: 'edit'; bot: AgentBot } | { type: 'create' };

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
      <div className="flex justify-end">
        <ConnectionButton model={model} configure={configure} empty />
      </div>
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
        <Typography type="h3">创建你的第一个 Bot</Typography>
        <Button onPress={create}>
          <Plus aria-hidden />
          创建 Bot
        </Button>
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
  const [panel, setPanel] = useState<Panel>();
  const [editingConnection, setEditingConnection] = useState(false);
  const wide = useMediaQuery('(min-width: 60rem)');
  const [search, setSearch] = useState('');
  const first = chats.data?.items[0]?.id;
  const currentId = chatId ?? (wide ? first : undefined);
  const feed = useContactFeed(currentId);
  useEffect(() => {
    if (wide && !chatId && first) select(first, true);
  }, [wide, chatId, first, select]);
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
  const history = new Map(chats.data.items.map((c) => [c.id, c]));
  const order = new Map(chats.data.items.map((c, index) => [c.id, index]));
  const contacts: Contact[] = all.map((bot) => {
    const id = bot.conversationId;
    const entry = history.get(id);
    const draft = composers.drafts[id]?.text;
    const failed = composers.pending.some((message) => message.chat === id && message.failure);
    const preview =
      entry?.lastMessage
        ?.split('\n')
        .find((line) => line.trim())
        ?.trim() || '发起聊天';
    return {
      bot,
      id,
      preview: failed
        ? '消息发送失败'
        : id !== currentId && draft?.trim()
          ? `[草稿] ${draft}`
          : preview,
      date: entry?.lastMessageAt ?? null,
      unread: entry?.unreadCount ?? 0,
      working:
        !!entry?.active &&
        !entry.needsApproval &&
        feed.status === 'live' &&
        !chats.isRefetchError &&
        !!config.data?.enabled,
      needsApproval: entry?.needsApproval ?? false,
    };
  });
  contacts.sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1));
  const current = contacts.find((item) => item.id === currentId);
  const close = () => setPanel(undefined);
  function saved(value: AgentBot) {
    client.setQueryData(agentQueries.bots(owner).queryKey, (old) => ({
      items: [value, ...(old?.items ?? []).filter((b) => b.id !== value.id)],
    }));
    close();
    if (panel?.type === 'create') {
      setSearch('');
      select(value.conversationId);
    }
    refreshWork();
  }
  function refreshWork() {
    void client.invalidateQueries({ queryKey: agentQueries.chats(owner).queryKey });
    if (currentId)
      void client.invalidateQueries({ queryKey: agentQueries.detail(owner, currentId).queryKey });
  }
  const create = () => setPanel({ type: 'create' });
  const configure = () => setEditingConnection(true);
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
        <FirstContact configure={configure} model={config.data.model} create={create} />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] min-[60rem]:grid-cols-[clamp(16rem,23vw,21rem)_minmax(0,1fr)]">
          <Contacts
            contacts={contacts}
            search={search}
            setSearch={setSearch}
            current={currentId}
            hidden={!wide && !!currentId}
            create={create}
            configure={configure}
            model={config.data.model}
          />
          {current ? (
            <div className="flex min-h-0 min-w-0 flex-col">
              <Chat
                key={current.id}
                contact={current}
                back={wide ? undefined : back}
                configure={configure}
                edit={() => setPanel({ type: 'edit', bot: current.bot })}
                config={config.data}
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
          {...(panel.type === 'edit' ? { initial: panel.bot } : {})}
          config={config.data}
          onConfigure={configure}
          onSaved={saved}
          onClose={close}
        />
      )}
      {editingConnection && (
        <ModelConnection
          config={config.data}
          hasBots={all.length > 0}
          onAddressChange={refreshWork}
          onClose={() => setEditingConnection(false)}
        />
      )}
    </section>
  );
}
