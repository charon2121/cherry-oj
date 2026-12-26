import { cn } from '@heroui/react';
import { Activity, BookOpen, Bot, CodeXml } from 'lucide-react';

import type { AgentBot } from '@/generated/api';

export const botAvatars = {
  BOT: { icon: Bot, label: '助手' },
  CODE: { icon: CodeXml, label: '代码' },
  BOOK: { icon: BookOpen, label: '题库' },
  ACTIVITY: { icon: Activity, label: '运营' },
} as const;

export function BotMark({
  avatar,
  large = false,
}: {
  avatar: AgentBot['avatar'];
  large?: boolean;
}) {
  const Icon = botAvatars[avatar].icon;
  return (
    <span
      aria-hidden
      className={cn(
        'bg-accent-soft text-accent-soft-foreground inline-grid shrink-0 place-items-center rounded-xl',
        large ? 'shadow-surface size-16' : 'size-9',
      )}
    >
      <Icon className={large ? 'size-8' : 'size-5'} strokeWidth={1.8} />
    </span>
  );
}
