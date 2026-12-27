import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentDetail, AgentMessageRequest } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { newIdempotencyKey } from '@/lib/api/idempotency-key';

import { agentApi, agentQueries, prependHistory } from '../api/agent-api';
import { isActive } from '../run-state';

export function refreshChat(client: QueryClient, owner: string, id: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: agentQueries.detail(owner, id).queryKey }),
    client.invalidateQueries({ queryKey: agentQueries.chats(owner).queryKey }),
  ]);
}

export function useChat(id: string) {
  const owner = useAdminId();
  return useQuery(agentQueries.detail(owner, id));
}

export type ComposerDraft = { text: string; artifactId?: string };
export type PendingMessage = {
  chat: string;
  request: AgentMessageRequest;
  createdAt: string;
  failure?: string;
};
export function useComposers() {
  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  const [previousRuns, remember] = useState<Record<string, string[]>>({});
  const [pending, setPending] = useState<PendingMessage[]>([]);
  function change(chat: string, value: ComposerDraft) {
    setDrafts((old) => ({ ...old, [chat]: value }));
  }
  return { drafts, pending, change, setPending, previousRuns, remember };
}
export type Composers = ReturnType<typeof useComposers>;

export function useMessages(chat: string, state: AgentDetail, composers: Composers) {
  const owner = useAdminId();
  const client = useQueryClient();
  const { pending, setPending, drafts, change } = composers;
  const draft = drafts[chat] ?? { text: '' };
  const messages = state.messages;
  const known = new Set(messages.map((m) => m.clientMessageId));
  const unsent = pending.filter(
    (item) => item.chat === chat && !known.has(item.request.clientMessageId),
  );
  // 以打开这个联系人的时刻为界，加载历史、切回和刷新都不重播。
  const [initial] = useState(() => ({
    sequence: messages.at(-1)?.sequence ?? 0,
    pending: new Set(unsent.map((item) => item.request.clientMessageId)),
  }));
  const earlier = useMutation({
    mutationFn: (before: number) => agentApi.earlier(owner, chat, before),
    onSuccess: (page) => {
      if (page.conversation.id === chat)
        client.setQueryData(
          agentQueries.detail(owner, chat).queryKey,
          (old) => old && prependHistory(old, page),
        );
    },
  });
  function discard(id: string) {
    setPending((old) => old.filter((item) => item.request.clientMessageId !== id));
  }
  const send = useMutation({
    scope: { id: `agent:${owner}:${chat}` },
    gcTime: 0,
    mutationFn: (request: AgentMessageRequest) => agentApi.send(owner, chat, request),
    onSuccess: (message, request) => {
      client.setQueryData(agentQueries.detail(owner, chat).queryKey, (old) =>
        !old || old.messages.some((m) => m.id === message.id)
          ? old
          : {
              ...old,
              messages: [...old.messages, message].sort((a, b) => a.sequence - b.sequence),
            },
      );
      discard(request.clientMessageId);
      void refreshChat(client, owner, chat);
    },
    onError: (error, request) => {
      setPending((old) =>
        old.map((item) =>
          item.request.clientMessageId === request.clientMessageId
            ? { ...item, failure: apiErrorMessage(error, '发送失败。') }
            : item,
        ),
      );
    },
  });
  function submit() {
    if (!draft.text.trim() || [...draft.text].length > 16000) return;
    const request = { ...draft, clientMessageId: newIdempotencyKey() };
    const roots = state.runs.filter((run) => !run.parentId && isActive(run)).map((run) => run.id);
    if (roots.length) composers.remember((old) => ({ ...old, [request.clientMessageId]: roots }));
    const createdAt = new Date().toISOString();
    setPending((old) => [...old, { chat, request, createdAt }]);
    change(chat, { text: '' });
    send.mutate(request);
  }
  function retry(request: AgentMessageRequest) {
    setPending((old) =>
      old.map((item) =>
        item.request.clientMessageId === request.clientMessageId
          ? { chat, request, createdAt: item.createdAt }
          : item,
      ),
    );
    send.mutate(request);
  }
  return {
    draft,
    initial,
    previousRuns: composers.previousRuns,
    change: (next: ComposerDraft) => change(chat, next),
    submit,
    retry,
    discard,
    unsent,
    earlier,
    messages,
    hasEarlier: state.hasEarlier,
  };
}
