import { Button, cn, Tooltip } from '@heroui/react';
import { ArrowLeft, Boxes, ChevronDown, Settings2 } from 'lucide-react';
import type { ReactNode } from 'react';

import { BotMark } from './bot-mark';
import type { Contact } from './contacts';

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
  details,
}: HeaderProps & { activity?: string; unsynced?: boolean; stop?: ReactNode; details?: ReactNode }) {
  const { bot, working, needsApproval } = contact;
  const stale = contact.stale || unsynced;
  const publicEdits = bot.scope === 'ALL' && bot.tools.includes('problem_update_public');
  const mode = bot.autonomy === 'AUTONOMOUS' ? '自主' : '协作';
  const identity =
    bot.autonomy === 'ADVISOR'
      ? '顾问 · 只读'
      : bot.tools.includes('problem_publish')
        ? mode + (bot.autonomy === 'AUTONOMOUS' ? ' · 可自动公开' : ' · 公开需审批')
        : publicEdits
          ? mode + (bot.autonomy === 'AUTONOMOUS' ? ' · 公开题面可直接修改' : ' · 公开题面需审批')
          : mode;
  const status = !bot.enabled
    ? '已停用'
    : stale
      ? '状态暂未同步'
      : needsApproval
        ? '待审批'
        : activity || identity;
  const modelLabel = model ? `当前模型 ${model}` : '添加模型';
  return (
    <header className="border-separator bg-surface text-surface-foreground flex min-h-16 min-w-0 shrink-0 items-center border-b px-1 py-2 sm:gap-1 sm:px-4">
      {back && (
        <Button isIconOnly variant="ghost" aria-label="返回联系人" onPress={back}>
          <ArrowLeft aria-hidden />
        </Button>
      )}
      <h1 className="min-w-0 flex-1" aria-label={bot.name}>
        <Tooltip delay={350}>
          <Button
            variant="ghost"
            size="lg"
            className="max-w-full min-w-0 justify-start gap-2 px-1 pr-2 text-left"
            aria-label={`Bot 设置 · ${bot.name}`}
            aria-describedby="agent-activity"
            onPress={edit}
          >
            <BotMark
              avatar={bot.avatar}
              avatarFileId={bot.avatarFileId}
              working={!stale && working}
              needsApproval={!stale && needsApproval}
              small={!!back}
            />
            <span className="grid min-w-0 gap-0.5">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate text-sm font-semibold">{bot.name}</span>
                <Settings2 aria-hidden size={14} className="text-muted shrink-0" />
              </span>
              <span
                id="agent-activity"
                role="status"
                className={cn(
                  'truncate text-xs font-normal',
                  !stale && needsApproval ? 'text-warning-soft-foreground' : 'text-muted',
                )}
              >
                {status}
              </span>
            </span>
          </Button>
          <Tooltip.Content className="max-w-72 wrap-anywhere">
            Bot 设置 · {bot.name}
          </Tooltip.Content>
        </Tooltip>
      </h1>
      {stop}
      <Tooltip delay={350}>
        <Button
          size={back ? 'md' : 'sm'}
          variant={back ? 'ghost' : 'tertiary'}
          className="max-w-48 gap-1.5"
          isIconOnly={!!back}
          aria-label={modelLabel}
          onPress={model ? pickModel : configure}
        >
          {back ? (
            <Boxes aria-hidden />
          ) : (
            <>
              <span className="min-w-0 truncate">{model ?? '添加模型'}</span>
              <ChevronDown aria-hidden />
            </>
          )}
        </Button>
        <Tooltip.Content>
          {model ? `${bot.connectionId ? '固定使用' : '跟随默认'} · ${model}` : modelLabel}
        </Tooltip.Content>
      </Tooltip>
      {details}
    </header>
  );
}
