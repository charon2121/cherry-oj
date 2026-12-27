import './bot-mark.css';

import { Avatar, Badge } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';

import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot } from '@/generated/api';

import { agentQueries } from '../api/agent-api';
import { botAvatars } from './avatar-portraits';

type BotMarkProps = {
  avatar: AgentBot['avatar'];
  avatarFileId?: string | null;
  preview?: Blob | null;
  large?: boolean;
  small?: boolean;
  working?: boolean;
  needsApproval?: boolean;
};

// 列表、标题和历史消息复用同一张已鉴权的图片，最后一处卸载时释放地址。
const photoUrls = new WeakMap<Blob, { url: string; count: number }>();

function Photo({ blob }: { blob: Blob }) {
  const image = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    if (!image.current) return;
    const entry = photoUrls.get(blob) ?? { url: URL.createObjectURL(blob), count: 0 };
    entry.count++;
    photoUrls.set(blob, entry);
    image.current.src = entry.url;
    return () => {
      entry.count--;
      if (entry.count === 0) {
        photoUrls.delete(blob);
        URL.revokeObjectURL(entry.url);
      }
    };
  }, [blob]);
  return <img ref={image} alt="" className="size-full object-cover" />;
}

function SavedPhoto({ avatar, id }: { avatar: AgentBot['avatar']; id: string }) {
  const owner = useAdminId();
  const file = useQuery(agentQueries.avatar(owner, id));
  const Portrait = botAvatars[avatar].portrait;
  return file.data && !file.isError ? <Photo blob={file.data} /> : <Portrait />;
}

export function BotMark({
  avatar,
  avatarFileId,
  preview,
  large,
  small,
  working,
  needsApproval,
}: BotMarkProps) {
  const Portrait = botAvatars[avatar].portrait;
  return (
    <Badge.Anchor
      aria-hidden
      className="agent-portrait"
      data-working={working || undefined}
      data-needs-approval={needsApproval || undefined}
    >
      <Avatar size={small ? 'sm' : large ? 'lg' : 'md'} className="rounded-full">
        <Avatar.Fallback>
          {preview ? (
            <Photo blob={preview} />
          ) : avatarFileId ? (
            <SavedPhoto avatar={avatar} id={avatarFileId} />
          ) : (
            <Portrait />
          )}
        </Avatar.Fallback>
      </Avatar>
      {working && avatarFileId && (
        <svg
          className="text-accent absolute -inset-1 m-0 size-[calc(100%+0.5rem)] motion-safe:animate-[spin_2.8s_linear_infinite]"
          viewBox="0 0 56 56"
          fill="none"
        >
          <circle
            cx="28"
            cy="28"
            r="26"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="38 43.68"
          />
        </svg>
      )}
      {working && (
        <Badge size="sm" color="accent" placement="bottom-right" className="px-1">
          <svg
            className="agent-portrait-dots m-0 h-3 w-3.5"
            viewBox="0 0 14 12"
            fill="currentColor"
          >
            <circle cx="2" cy="6" r="1.6" />
            <circle cx="7" cy="6" r="1.6" />
            <circle cx="12" cy="6" r="1.6" />
          </svg>
        </Badge>
      )}
      {needsApproval && (
        <Badge size="sm" color="warning" placement={working ? 'top-right' : 'bottom-right'}>
          !
        </Badge>
      )}
    </Badge.Anchor>
  );
}
