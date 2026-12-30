import { Button, cn, Dropdown, Label, SearchField, Tooltip, Typography } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { Boxes, CloudOff, PanelLeftClose, PanelLeftOpen, Pause, Pencil, Plus } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import type { AgentBot } from '@/generated/api';

import { type BotAction, botActions } from './bot-actions';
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
  draft: boolean;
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
    <Button
      size={empty ? 'md' : 'sm'}
      variant={empty ? (model ? 'tertiary' : 'primary') : 'ghost'}
      aria-label={model ? `模型管理，默认模型 ${model}` : '添加模型连接'}
      onPress={configure}
    >
      <Boxes aria-hidden />
      {model ? '模型管理' : '添加模型'}
    </Button>
  );
}

type ContactAction = (bot: AgentBot, kind: BotAction) => void;

export function matchesSearch(bot: AgentBot, search: string) {
  return bot.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
}

function ContactRow({
  contact,
  current,
  compact,
  onAction,
}: {
  contact: Contact;
  current: boolean;
  compact: boolean;
  onAction: ContactAction;
}) {
  const { bot, id, preview, date, unread, working, needsApproval } = contact;
  const [open, setOpen] = useState(false);
  const [showName, setShowName] = useState(false);
  const link = useRef<HTMLAnchorElement>(null);
  const status = !bot.enabled
    ? '已停用'
    : contact.stale
      ? '未同步'
      : needsApproval
        ? '待审批'
        : working
          ? '工作中'
          : undefined;
  const label = [bot.name, status, unread > 0 && `${unread} 条未读消息`, contact.draft && '草稿']
    .filter(Boolean)
    .join(' · ');
  const Marker = !bot.enabled
    ? Pause
    : contact.stale
      ? CloudOff
      : contact.draft && !working && !needsApproval
        ? Pencil
        : null;
  const count = unread > 0 && (
    <span
      aria-label={`${unread} 条未读消息`}
      className={cn(
        'bg-accent text-accent-foreground grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1 text-xs font-semibold tabular-nums',
        compact && 'ring-surface absolute top-0 right-0 ring-2',
      )}
    >
      {unread > 99 ? '99+' : unread}
    </span>
  );

  // 只在切换或改变布局时定位。收到新消息重排时，不打断用户翻看其他联系人。
  useLayoutEffect(() => {
    if (current) link.current?.scrollIntoView({ block: 'nearest' });
  }, [current, compact]);

  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      <Link
        ref={link}
        to="/admin/agent"
        onPointerEnter={(event) => {
          if (compact && event.pointerType === 'mouse') setShowName(true);
        }}
        onPointerLeave={() => setShowName(false)}
        onFocus={(event) => setShowName(compact && event.currentTarget.matches(':focus-visible'))}
        onBlur={() => setShowName(false)}
        onPointerDown={() => setShowName(false)}
        onContextMenu={(event) => {
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' || event.key === 'Enter') setShowName(false);
          if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        search={{ chat: id }}
        resetScroll={false}
        aria-current={current ? 'page' : undefined}
        aria-label={compact ? label : undefined}
        title={compact ? undefined : label}
        className={cn(
          'focus-visible:outline-focus relative flex min-w-0 items-center rounded-2xl outline-offset-[-2px] transition-colors duration-150 focus-visible:outline-2 motion-reduce:transition-none',
          compact ? 'justify-center py-2' : 'gap-3 px-3 py-2.5',
          current
            ? 'bg-accent-soft text-accent-soft-foreground'
            : 'text-foreground hover:bg-default/60',
          compact &&
            current &&
            'before:bg-accent before:absolute before:left-0 before:h-7 before:w-1 before:rounded-full',
        )}
      >
        <BotMark
          avatar={bot.avatar}
          avatarFileId={bot.avatarFileId}
          working={working}
          needsApproval={needsApproval && !contact.stale}
          large={!compact}
        />
        {compact ? (
          <>
            {count}
            {Marker && (
              <span className="bg-default text-default-foreground ring-surface absolute right-1 bottom-1 grid size-4 place-items-center rounded-full ring-2">
                <Marker size={11} aria-hidden />
              </span>
            )}
          </>
        ) : (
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
                    contact.stale || !bot.enabled
                      ? 'text-muted'
                      : needsApproval
                        ? 'text-warning-soft-foreground'
                        : 'text-accent-soft-foreground',
                  )}
                >
                  {status}
                </span>
              )}
              <span className={cn('min-w-0 flex-1 truncate', !current && 'text-muted')}>
                {preview}
              </span>
              {count}
            </span>
          </span>
        )}
      </Link>
      {compact && showName && !open && (
        <Tooltip isOpen>
          <Tooltip.Content triggerRef={link} placement="right" className="max-w-64 wrap-anywhere">
            {label}
          </Tooltip.Content>
        </Tooltip>
      )}
      <Dropdown.Popover triggerRef={link} placement="bottom start" className="min-w-40">
        <Dropdown.Menu aria-label={`${bot.name} 的更多操作`}>
          {botActions(bot.enabled).map(([kind, name, Icon]) => (
            <Dropdown.Item
              key={kind}
              id={kind}
              textValue={name}
              variant={kind === 'delete' ? 'danger' : 'default'}
              onAction={() => onAction(bot, kind)}
            >
              <Icon
                aria-hidden
                size={16}
                className={kind === 'delete' ? 'text-danger-soft-foreground' : 'text-muted'}
              />
              <Label className={kind === 'delete' ? 'text-danger-soft-foreground' : ''}>
                {name}
              </Label>
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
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
  onAction,
  compact,
  toggle,
}: {
  contacts: Contact[];
  current: string | undefined;
  model: string | null;
  configure: () => void;
  create: () => void;
  hidden: boolean;
  search: string;
  setSearch: (value: string) => void;
  onAction: ContactAction;
  compact: boolean;
  toggle: (() => void) | undefined;
}) {
  const matches = contacts.filter(({ bot }) => matchesSearch(bot, search));
  const toggleName = compact ? '展开联系人' : '收起联系人';
  const add = (
    <Tooltip delay={350}>
      <Button variant="secondary" isIconOnly aria-label="创建 Bot" onPress={create}>
        <Plus aria-hidden />
      </Button>
      <Tooltip.Content placement={compact ? 'right' : 'bottom'}>创建 Bot</Tooltip.Content>
    </Tooltip>
  );
  return (
    <aside
      aria-label="Bot 联系人"
      className={cn(
        'bg-surface text-surface-foreground border-separator min-h-0 min-w-0 flex-col overflow-hidden min-[60rem]:border-r',
        hidden ? 'hidden' : 'flex',
      )}
    >
      <div
        className={cn(
          'flex shrink-0 items-center',
          compact ? 'min-h-16 justify-center' : 'min-h-16 gap-1 pr-3 pl-4 min-[60rem]:pl-2',
        )}
      >
        {toggle && (
          <Tooltip delay={350}>
            <Button
              isIconOnly
              variant="ghost"
              aria-label={toggleName}
              aria-expanded={!compact}
              aria-controls="agent-contacts"
              onPress={toggle}
            >
              {compact ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
            </Button>
            <Tooltip.Content placement={compact ? 'right' : 'bottom'}>{toggleName}</Tooltip.Content>
          </Tooltip>
        )}
        {!compact && (
          <Typography type="h6" className="min-w-0 flex-1 whitespace-nowrap">
            联系人
          </Typography>
        )}
        {!compact && <ConnectionButton model={model} configure={configure} />}
        {!compact && add}
      </div>
      {!compact && (
        <div className="px-3 pb-3">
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
      )}
      <nav
        id="agent-contacts"
        aria-label="联系人列表"
        className={cn(
          'grid min-h-0 flex-1 content-start gap-1 overflow-x-hidden overflow-y-auto overscroll-contain px-2 pb-2',
          compact && 'border-separator mx-1 border-t px-1 pt-3',
        )}
      >
        {matches.map((contact) => (
          <ContactRow
            key={contact.bot.id}
            contact={contact}
            current={current === contact.id}
            compact={compact}
            onAction={onAction}
          />
        ))}
        {compact && <div className="flex justify-center py-2">{add}</div>}
        {!matches.length && (
          <Typography type="body-sm" color="muted" role="status" className="py-6 text-center">
            没有找到联系人
          </Typography>
        )}
      </nav>
    </aside>
  );
}
