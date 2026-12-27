import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import { type RefObject, useEffect, useEffectEvent, useState } from 'react';

import { authKeys } from '@/features/auth/api/session-query';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentDetail } from '@/generated/api';

import { agentApi, agentQueries } from '../api/agent-api';
import { type ConnectionState, subscribeToContacts } from '../api/events';
import { refreshChat } from './use-chat';

/** 一个账号共用一条推送。切换联系人时只切换需要重读的详情。 */
export function useContactFeed(current: string | undefined) {
  const owner = useAdminId();
  const client = useQueryClient();
  const [status, setStatus] = useState<ConnectionState>('live');
  const [subscription, setSubscription] = useState(0);
  const selected = useEffectEvent(() => current);

  useEffect(() => {
    const chats = agentQueries.chats(owner).queryKey;
    const bots = agentQueries.bots(owner).queryKey;
    const changed = new Map<string, number>();
    let reconnect = false;
    let timer: number | undefined;
    let syncing = false;
    let closed = false;

    async function refresh(queryKey: QueryKey) {
      const filter = { queryKey, exact: true, type: 'active' as const };
      // 先等旧读取结束，再用推送之后的快照覆盖，避免复用推送之前的首屏请求。
      if (client.isFetching(filter)) await client.refetchQueries(filter, { cancelRefetch: false });
      if (!closed) await client.refetchQueries(filter);
    }
    function schedule() {
      if (closed || syncing || timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        const id = selected();
        const detail =
          id && (reconnect || changed.has(id)) ? agentQueries.detail(owner, id).queryKey : null;
        reconnect = false;
        changed.clear();
        syncing = true;
        void Promise.all([refresh(chats), refresh(bots), detail && refresh(detail)]).finally(() => {
          syncing = false;
          if (changed.size || reconnect) schedule();
        });
      }, 64);
    }

    const unsubscribe = subscribeToContacts(
      owner,
      (event) => {
        const id = event.conversationId;
        const known = client.getQueryData(chats)?.items.find((row) => row.id === id)?.revision;
        const detail = client.getQueryData(agentQueries.detail(owner, id).queryKey)?.conversation
          .revision;
        if ((changed.get(id) ?? -1) >= event.revision) return;
        if (
          known !== undefined &&
          known >= event.revision &&
          (selected() !== id || (detail ?? -1) >= event.revision)
        )
          return;
        changed.set(id, event.revision);
        schedule();
      },
      (next) => {
        setStatus(next);
        if (next === 'live') {
          reconnect = true;
          schedule();
        } else if (next === 'blocked') {
          void client.invalidateQueries({ queryKey: authKeys.session() });
        }
      },
    );
    return () => {
      closed = true;
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [client, owner, subscription]);

  return { status, retry: () => setSubscription((value) => value + 1) };
}

export function useReadReceipt(
  state: AgentDetail,
  view: RefObject<HTMLDivElement | null>,
  away: boolean,
) {
  const owner = useAdminId();
  const client = useQueryClient();
  const { id, unreadCount } = state.conversation;
  const sequence = state.messages.at(-1)?.sequence;
  useEffect(() => {
    if (away || !unreadCount || !sequence) return;
    let marking = false;
    function read() {
      const element = view.current;
      if (
        !element ||
        !element.clientHeight ||
        element.closest('[aria-hidden=true], [inert]') ||
        document.visibilityState !== 'visible' ||
        marking ||
        !sequence
      )
        return;
      if (element.scrollHeight - element.clientHeight - element.scrollTop >= 32) return;
      marking = true;
      void agentApi
        .markRead(owner, id, { sequence })
        .then(() => refreshChat(client, owner, id))
        .catch(() => {
          marking = false;
        });
    }
    const frame = requestAnimationFrame(read);
    document.addEventListener('visibilitychange', read);
    document.addEventListener('focusin', read);
    window.addEventListener('focus', read);
    window.addEventListener('online', read);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', read);
      document.removeEventListener('focusin', read);
      window.removeEventListener('focus', read);
      window.removeEventListener('online', read);
    };
  }, [away, client, id, owner, sequence, unreadCount, view]);
}
