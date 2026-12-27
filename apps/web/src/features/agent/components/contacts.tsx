import { Button, cn, SearchField, Tooltip, Typography } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Boxes, ChevronDown, Plus, Settings2 } from 'lucide-react';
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
  stale: boolean;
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
  sidebar,
}: {
  model: string | null;
  configure: () => void;
  empty?: boolean;
  sidebar?: boolean;
}) {
  return (
    <Button
      size={empty || sidebar ? 'md' : 'sm'}
      isIconOnly={!empty && !sidebar}
      className={cn(sidebar && 'w-full min-w-0 justify-start gap-2')}
      variant={model ? 'tertiary' : empty ? 'primary' : 'secondary'}
      aria-label={model ? `模型管理，当前为 ${model}` : '添加模型连接'}
      onPress={configure}
    >
      {model ? <Boxes aria-hidden /> : <Plus aria-hidden />}
      {(empty || sidebar) && (model ? '模型管理' : '添加模型')}
      {model && (sidebar || empty) && (
        <span className="text-muted ml-auto max-w-32 min-w-0 truncate font-normal">{model}</span>
      )}
    </Button>
  );
}

function ContactRow({ contact, current }: { contact: Contact; current: boolean }) {
  const { bot, id, preview, date, unread, working, needsApproval } = contact;
  const status = contact.stale
    ? '未同步'
    : needsApproval
      ? '待审批'
      : working
        ? '工作中'
        : undefined;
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
        needsApproval={needsApproval && !contact.stale}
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
          {status && (
            <span
              className={cn(
                'shrink-0 text-xs font-medium',
                contact.stale
                  ? 'text-muted'
                  : needsApproval
                    ? 'text-warning-soft-foreground'
                    : 'text-accent-soft-foreground',
              )}
            >
              {status}
            </span>
          )}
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
        className="grid min-h-0 flex-1 content-start gap-1 overflow-y-auto overscroll-contain px-2 pb-2"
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
      <div className="border-separator shrink-0 border-t p-3">
        <ConnectionButton sidebar model={model} configure={configure} />
      </div>
    </aside>
  );
}

export type HeaderProps = {
  contact: Contact;
  pickModel: () => void;
  edit: () => void;
  back: (() => void) | undefined;
  configure: () => void;
  model: string | null;
};

export function ChatHeader({
  contact,
  edit,
  pickModel,
  back,
  configure,
  model,
  activity,
  unsynced,
  stop,
}: HeaderProps & { activity?: string; unsynced?: boolean; stop?: ReactNode }) {
  const { bot, working, needsApproval } = contact;
  const stale = contact.stale || unsynced;
  const publicEdits = bot.scope === 'ALL' && bot.tools.includes('problem_update_public');
  const identity =
    bot.autonomy === 'ADVISOR'
      ? '顾问 · 只读'
      : bot.autonomy === 'AUTONOMOUS'
        ? publicEdits
          ? '自主 · 公开题面可直接修改'
          : '自主 · 未开放公开题面'
        : '协作 · ' + (publicEdits ? '公开题面需审批' : '未开放公开题面');
  const status = stale ? '状态暂未同步' : needsApproval ? '待审批' : activity || identity;
  return (
    <header className="border-separator bg-surface text-surface-foreground flex min-h-16 min-w-0 shrink-0 items-center gap-1 border-b px-2 py-2 sm:px-4">
      {back && (
        <Button isIconOnly variant="ghost" aria-label="返回联系人" onPress={back}>
          <ArrowLeft aria-hidden />
        </Button>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
        <BotMark
          avatar={bot.avatar}
          avatarFileId={bot.avatarFileId}
          working={!stale && working}
          needsApproval={!stale && needsApproval}
        />
        <div className="grid min-w-0 gap-0.5">
          <h1 className="line-clamp-2 text-sm font-semibold wrap-anywhere" title={bot.name}>
            {bot.name}
          </h1>
          <span
            role="status"
            className={cn(
              'text-xs wrap-anywhere',
              !stale && needsApproval ? 'text-warning-soft-foreground' : 'text-muted',
            )}
          >
            {status}
          </span>
        </div>
      </div>
      {stop}
      {back ? (
        <ConnectionButton model={model} configure={configure} />
      ) : (
        model && (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted max-w-52 min-w-0 gap-1"
            aria-label={`当前模型 ${model}`}
            onPress={pickModel}
          >
            <span className="truncate">{model}</span>
            <ChevronDown aria-hidden />
          </Button>
        )
      )}
      <Tooltip delay={400}>
        <Button variant="ghost" isIconOnly aria-label="Bot 设置" onPress={edit}>
          <Settings2 aria-hidden />
        </Button>
        <Tooltip.Content>Bot 设置</Tooltip.Content>
      </Tooltip>
    </header>
  );
}
