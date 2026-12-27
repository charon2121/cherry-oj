import { Button, cn, SearchField, Tooltip, Typography } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Plug, Plus, Settings2 } from 'lucide-react';
import type { ReactNode } from 'react';

import type { AgentBot } from '@/generated/api';

import { BotMark } from './bot-mark';

export type Contact = {
  bot: AgentBot;
  id: string;
  preview: string;
  date: string | null;
  unread: number;
  working: boolean;
  needsApproval: boolean;
};

const clock = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const calendar = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
function contactTime(value: string) {
  const date = new Date(value);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return clock.format(date);
  now.setDate(now.getDate() - 1);
  return date.toDateString() === now.toDateString() ? '昨天' : calendar.format(date);
}

export function ConnectionButton({
  model,
  configure,
  empty,
}: {
  model: string | null;
  configure: () => void;
  empty?: boolean;
}) {
  return (
    <Tooltip delay={400}>
      <Button
        variant="ghost"
        isIconOnly={!empty}
        aria-label={empty ? '模型连接' : model ? `模型连接，当前为 ${model}` : '设置模型连接'}
        onPress={configure}
      >
        <Plug aria-hidden />
        <span className={empty ? 'max-w-40 truncate' : 'sr-only'}>{model ?? '设置模型'}</span>
      </Button>
      <Tooltip.Content>{model ? `模型连接 · ${model}` : '设置模型连接'}</Tooltip.Content>
    </Tooltip>
  );
}

function ContactRow({ contact, current }: { contact: Contact; current: boolean }) {
  const { bot, id, preview, date, unread, working, needsApproval } = contact;
  const status = needsApproval ? '待审批' : working ? '工作中' : undefined;
  return (
    <Link
      to="/admin/agent"
      search={{ chat: id }}
      resetScroll={false}
      aria-current={current ? 'page' : undefined}
      title={status ? `${bot.name} · ${status}` : bot.name}
      className={cn(
        'focus-visible:outline-focus flex min-w-0 items-center gap-3 rounded-2xl px-3 py-3 outline-offset-[-2px] transition-colors duration-150 focus-visible:outline-2 motion-reduce:transition-none',
        current
          ? 'bg-accent-soft text-accent-soft-foreground'
          : 'text-foreground hover:bg-default/60',
      )}
    >
      <BotMark
        avatar={bot.avatar}
        avatarFileId={bot.avatarFileId}
        working={working}
        needsApproval={needsApproval}
        large
      />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{bot.name}</span>
          {date && (
            <time
              dateTime={date}
              className={cn('shrink-0 text-xs tabular-nums', !current && 'text-muted')}
            >
              {contactTime(date)}
            </time>
          )}
        </span>
        <span className="flex h-5 min-w-0 items-center gap-1.5 text-sm">
          {status && <span className="sr-only">{status}</span>}
          <span className={cn('min-w-0 flex-1 truncate', !current && 'text-muted')}>{preview}</span>
          {unread > 0 && (
            <span
              aria-label={`${unread} 条未读消息`}
              className="bg-accent text-accent-foreground grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1 text-xs font-semibold tabular-nums"
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}

export function Contacts({
  contacts,
  current,
  model,
  configure,
  create,
  hidden,
  search,
  setSearch,
}: {
  contacts: Contact[];
  current: string | undefined;
  model: string | null;
  configure: () => void;
  create: () => void;
  hidden: boolean;
  search: string;
  setSearch: (value: string) => void;
}) {
  const term = search.trim().toLocaleLowerCase();
  const matches = contacts.filter(({ bot }) => bot.name.toLocaleLowerCase().includes(term));
  return (
    <aside
      aria-label="Bot 联系人"
      className={cn(
        'bg-surface text-surface-foreground border-separator min-h-0 min-w-0 flex-col min-[60rem]:border-r',
        hidden ? 'hidden' : 'flex',
      )}
    >
      <div className="flex shrink-0 items-center gap-1 px-4 pt-4 pb-3">
        <Typography type="h5" className="min-w-0 flex-1">
          联系人
        </Typography>
        <ConnectionButton model={model} configure={configure} />
        <Tooltip delay={400}>
          <Button variant="secondary" isIconOnly aria-label="创建 Bot" onPress={create}>
            <Plus aria-hidden />
          </Button>
          <Tooltip.Content>创建 Bot</Tooltip.Content>
        </Tooltip>
      </div>
      <div className="px-4 pb-3">
        <SearchField
          aria-label="搜索联系人"
          variant="secondary"
          value={search}
          onChange={setSearch}
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder="搜索联系人" />
            <SearchField.ClearButton aria-label="清空搜索" />
          </SearchField.Group>
        </SearchField>
      </div>
      <nav
        aria-label="联系人列表"
        className="grid min-h-0 content-start gap-1 overflow-y-auto overscroll-contain px-2 pb-2"
      >
        {matches.map((contact) => (
          <ContactRow key={contact.bot.id} contact={contact} current={current === contact.id} />
        ))}
        {!matches.length && (
          <Typography type="body-sm" color="muted" role="status" className="py-6 text-center">
            没有找到联系人
          </Typography>
        )}
      </nav>
    </aside>
  );
}

export type HeaderProps = {
  contact: Contact;
  edit: () => void;
  back: (() => void) | undefined;
  configure: () => void;
  model: string | null;
};

export function ChatHeader({
  contact,
  edit,
  back,
  configure,
  model,
  activity,
  stop,
}: HeaderProps & { activity?: string; stop?: ReactNode }) {
  const { bot, working, needsApproval } = contact;
  return (
    <header className="border-separator bg-surface text-surface-foreground flex min-h-16 min-w-0 shrink-0 items-center gap-1 border-b px-2 py-2 sm:px-4">
      {back && (
        <Button isIconOnly variant="ghost" aria-label="返回联系人" onPress={back}>
          <ArrowLeft aria-hidden />
        </Button>
      )}
      <div className="min-w-0 flex-1">
        <Button
          className="h-auto max-w-full justify-start gap-2 px-1 py-1"
          variant="ghost"
          onPress={edit}
          aria-label={`编辑 ${bot.name}`}
        >
          <BotMark
            avatar={bot.avatar}
            avatarFileId={bot.avatarFileId}
            working={working}
            needsApproval={needsApproval}
          />
          <span className="grid min-w-0 gap-0.5 text-left">
            <span className="truncate font-semibold">{bot.name}</span>
            {needsApproval && <span className="text-warning-soft-foreground text-xs">待审批</span>}
            {!needsApproval && activity && (
              <span role="status" className="text-muted truncate text-xs font-normal">
                {activity}
              </span>
            )}
          </span>
        </Button>
      </div>
      {stop}
      {back && <ConnectionButton model={model} configure={configure} />}
      <Tooltip delay={400}>
        <Button variant="ghost" isIconOnly aria-label="Bot 设置" onPress={edit}>
          <Settings2 aria-hidden />
        </Button>
        <Tooltip.Content>Bot 设置</Tooltip.Content>
      </Tooltip>
    </header>
  );
}
