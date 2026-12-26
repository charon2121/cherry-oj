import { Button, Chip, Drawer, Spinner, Toast, Tooltip, Typography } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  Check,
  ChevronDown,
  History,
  MessageSquare,
  Plug,
  Plus,
  Settings2,
  SquarePen,
} from 'lucide-react';
import { useEffect, useState } from 'react';

import { RequestState } from '@/components/request-state';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot, AgentConversation } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries, canKeepChat } from '../api/agent-api';
import { useComposers } from '../hooks/use-chat';
import { BotEditor } from './bot-editor';
import { BotMark } from './bot-mark';
import { Chat } from './chat';
import { ModelConnection } from './model-connection';

type Selection = (chat: string | undefined, replace?: boolean) => void;
type Panel = { type: 'library' } | { type: 'edit'; bot: AgentBot } | { type: 'create' };

function Library({
  bots,
  chats,
  current,
  close,
  choose,
  create,
  edit,
}: {
  bots: AgentBot[];
  chats: AgentConversation[];
  current: AgentBot;
  close: () => void;
  choose: (bot: AgentBot) => void;
  create: () => void;
  edit: (bot: AgentBot) => void;
}) {
  const [selected, setSelected] = useState(current);
  const history = chats.filter((chat) => chat.botId === selected.id);
  return (
    <Drawer.Backdrop
      isOpen
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Drawer.Content placement="left">
        <Drawer.Dialog>
          <Drawer.CloseTrigger aria-label="关闭" />
          <Drawer.Header>
            <Drawer.Heading>我的 Bot</Drawer.Heading>
          </Drawer.Header>
          <Drawer.Body className="grid content-start gap-5">
            <div className="grid gap-1">
              {bots.map((bot) => (
                <div key={bot.id} className="flex min-w-0 items-center gap-2">
                  <Button
                    variant={bot.id === selected.id ? 'tertiary' : 'ghost'}
                    aria-pressed={bot.id === selected.id}
                    onPress={() => setSelected(bot)}
                    className="min-w-0 flex-1 justify-start"
                  >
                    <BotMark avatar={bot.avatar} />
                    <span className="truncate">{bot.name}</span>
                    {bot.id === selected.id && <Check aria-hidden className="ml-auto" />}
                  </Button>
                  <Button
                    variant="ghost"
                    isIconOnly
                    aria-label={`编辑 ${bot.name}`}
                    onPress={() => edit(bot)}
                  >
                    <Settings2 aria-hidden />
                  </Button>
                </div>
              ))}
              <Button variant="outline" onPress={create}>
                <Plus aria-hidden />
                创建 Bot
              </Button>
            </div>
            <div className="border-separator min-w-0 border-t pt-3">
              <div className="flex min-w-0 items-center gap-2">
                <Typography type="h6" className="min-w-0 flex-1 truncate">
                  {selected.name}
                </Typography>
                <Button variant="secondary" size="sm" onPress={() => choose(selected)}>
                  <SquarePen aria-hidden />
                  新对话
                </Button>
              </div>
              <nav aria-label="历史对话" className="mt-3 grid min-w-0 gap-1">
                {history.map((chat) => (
                  <Link
                    key={chat.id}
                    to="/admin/agent"
                    search={{ chat: chat.id }}
                    onClick={close}
                    className="text-foreground hover:bg-default focus-visible:outline-focus data-[status=active]:bg-default flex min-w-0 items-center gap-2 rounded-xl px-2 py-2 text-sm outline-offset-2"
                  >
                    <MessageSquare className="text-muted size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                    {chat.needsApproval ? (
                      <Chip color="warning" size="sm" variant="soft">
                        待审批
                      </Chip>
                    ) : chat.active ? (
                      <Spinner size="sm" aria-label="进行中" />
                    ) : null}
                  </Link>
                ))}
                {!history.length && (
                  <Typography type="body-sm" color="muted" className="py-3">
                    还没有对话
                  </Typography>
                )}
              </nav>
            </div>
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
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
  const [chosen, setChosen] = useState<string>();
  const start = useMutation({
    mutationFn: (botId: string) => agentApi.start(owner, { botId }),
    onSuccess: (chat) => {
      client.setQueryData(agentQueries.chats(owner).queryKey, (old) => ({
        items: [chat, ...(old?.items ?? []).filter((c) => c.id !== chat.id)],
      }));
      select(chat.id);
    },
  });
  const latest = chats.data?.items[0]?.id;
  useEffect(() => {
    if (!chatId && latest && !start.isPending) select(latest, true);
  }, [chatId, latest, select, start.isPending]);
  const failure = [config, bots, chats].find(
    (q) => q.error && (!q.data || !canKeepChat(q.error)),
  )?.error;
  if (failure)
    return (
      <RequestState
        live="assertive"
        size="page"
        variant="error"
        title="无法加载 AI 助手"
        action={
          <Button
            onPress={() => {
              void config.refetch();
              void bots.refetch();
              void chats.refetch();
            }}
          >
            重试
          </Button>
        }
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
        progressLabel="正在获取对话"
      />
    );
  const all = bots.data.items,
    history = chats.data.items;
  const currentId = chatId ?? history[0]?.id;
  const chat = history.find((c) => c.id === currentId);
  const bot = all.find((b) => b.id === (chat?.botId ?? chosen)) ?? all[0];
  const close = () => setPanel(undefined);
  function begin(next: AgentBot) {
    close();
    setChosen(next.id);
    start.mutate(next.id);
  }
  function saved(value: AgentBot) {
    client.setQueryData(agentQueries.bots(owner).queryKey, (old) => ({
      items: [value, ...(old?.items ?? []).filter((b) => b.id !== value.id)],
    }));
    close();
    if (panel?.type === 'create') begin(value);
    else refreshWork();
  }
  function refreshWork() {
    void client.invalidateQueries({ queryKey: agentQueries.chats(owner).queryKey });
    if (currentId)
      void client.invalidateQueries({ queryKey: agentQueries.detail(owner, currentId).queryKey });
  }
  const create = () => setPanel({ type: 'create' });
  const edit = (bot: AgentBot) => setPanel({ type: 'edit', bot });
  const openLibrary = () => {
    setPanel({ type: 'library' });
    void chats.refetch();
    void bots.refetch();
  };
  const configure = () => setEditingConnection(true);

  return (
    <section
      data-agent-workspace
      aria-label="AI 助手"
      className="flex h-full min-h-0 min-w-0 flex-col"
    >
      <Toast.Provider placement="top" />
      <header className="border-separator flex min-w-0 shrink-0 items-center justify-between gap-2 border-b py-3 sm:py-4">
        {bot ? (
          <div className="flex min-w-0 items-center gap-1">
            <Button
              variant="ghost"
              aria-label={`切换 Bot 和对话，当前为 ${bot.name}`}
              className="min-w-0 justify-start gap-2 max-sm:px-1"
              onPress={openLibrary}
            >
              <BotMark avatar={bot.avatar} />
              <span className="min-w-0 truncate">{bot.name}</span>
              <ChevronDown aria-hidden />
            </Button>
            <Tooltip delay={400}>
              <Button
                isIconOnly
                variant="ghost"
                aria-label="Bot 设置"
                className="max-sm:hidden"
                onPress={() => edit(bot)}
              >
                <Settings2 aria-hidden />
              </Button>
              <Tooltip.Content>Bot 设置</Tooltip.Content>
            </Tooltip>
          </div>
        ) : (
          <Typography type="h3" render={({ children, ...props }) => <h1 {...props}>{children}</h1>}>
            AI 助手
          </Typography>
        )}
        <div className="flex min-w-0 items-center gap-1">
          {!chat && (
            <Button aria-label="模型连接" variant="ghost" onPress={configure} className="min-w-0">
              <Plug aria-hidden />
              <span className="max-w-40 truncate">{config.data.model ?? '设置模型'}</span>
            </Button>
          )}
          {bot && (
            <>
              <Tooltip delay={400}>
                <Button isIconOnly variant="ghost" aria-label="历史对话" onPress={openLibrary}>
                  <History aria-hidden />
                </Button>
                <Tooltip.Content>历史对话</Tooltip.Content>
              </Tooltip>
              <Button
                variant="secondary"
                aria-label="新对话"
                isPending={start.isPending}
                onPress={() => begin(bot)}
              >
                {start.isPending ? (
                  <Spinner size="sm" color="current" aria-hidden />
                ) : (
                  <SquarePen aria-hidden />
                )}
                <span className="max-sm:sr-only">新对话</span>
              </Button>
            </>
          )}
        </div>
      </header>
      <ErrorNotice
        message={start.isError ? apiErrorMessage(start.error, '无法创建对话。') : undefined}
      />
      {(bots.isRefetchError || chats.isRefetchError || config.isRefetchError) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
        >
          助手列表暂未同步
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              void bots.refetch();
              void chats.refetch();
              void config.refetch();
            }}
          >
            更新列表
          </Button>
        </div>
      )}
      {!bot ? (
        <div className="my-auto grid justify-items-center gap-5 py-6 text-center">
          <div className="relative isolate flex items-center justify-center py-3">
            <span
              aria-hidden
              className="bg-accent/10 absolute -inset-x-14 -inset-y-8 -z-10 rounded-full blur-3xl"
            />
            <span className="-mr-2 -rotate-12">
              <BotMark avatar="BOOK" />
            </span>
            <span className="z-10">
              <BotMark avatar="BOT" large />
            </span>
            <span className="-ml-2 rotate-12">
              <BotMark avatar="CODE" />
            </span>
          </div>
          <Typography type="h3">创建你的第一个 Bot</Typography>
          <Typography type="body-sm" color="muted">
            给它一份工作指令，选择能用的工具。
          </Typography>
          <Button onPress={create}>
            <Plus aria-hidden />
            创建 Bot
          </Button>
        </div>
      ) : chat ? (
        <Chat
          key={chat.id}
          id={chat.id}
          bot={bot}
          config={config.data}
          composers={composers}
          onConfigure={configure}
        />
      ) : (
        <RequestState
          variant={chatId ? 'error' : 'empty'}
          size="page"
          title={chatId ? '找不到这段对话' : '还没有对话'}
          action={
            <Button
              onPress={chatId ? () => select(undefined, true) : () => begin(bot)}
              isPending={start.isPending}
            >
              {chatId ? '返回最近对话' : '开始对话'}
            </Button>
          }
        />
      )}
      {panel?.type === 'library' && bot && (
        <Library
          bots={all}
          chats={history}
          current={bot}
          close={close}
          choose={begin}
          create={create}
          edit={edit}
        />
      )}
      {panel && panel.type !== 'library' && (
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
