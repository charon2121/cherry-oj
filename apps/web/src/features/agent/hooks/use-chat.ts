import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { authKeys } from '@/features/auth/api/session-query';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentDetail, AgentMessageRequest } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { newIdempotencyKey } from '@/lib/api/idempotency-key';

import { agentApi, agentQueries, prependHistory } from '../api/agent-api';
import { type ConnectionState, subscribeToChat } from '../api/events';

export function refreshChat(client: QueryClient, owner: string, id: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: agentQueries.detail(owner, id).queryKey }),
    client.invalidateQueries({ queryKey: agentQueries.chats(owner).queryKey }),
  ]);
}

type StreamText = { runId: string; revision: number; text: string };
export function useChat(id: string) {
  const owner = useAdminId();
  const client = useQueryClient();
  const detail = useQuery(agentQueries.detail(owner, id));
  const ready = detail.data !== undefined;
  const [status, setStatus] = useState<ConnectionState>('live');
  const [subscription, setSubscription] = useState(0);
  const [draft, setDraft] = useState<StreamText>();
  useEffect(() => {
    if (!ready) return;
    const key = agentQueries.detail(owner, id).queryKey;
    const revision = () => client.getQueryData(key)?.conversation.revision ?? 0;
    let flush: number | undefined;
    let requested = revision();
    let syncing = false;
    let closed = false;
    function schedule() {
      if (closed || syncing || flush !== undefined) return;
      flush = window.setTimeout(() => {
        flush = undefined;
        if (requested <= revision()) return;
        // 读取期间合并到达的版本，重连重放同一游标不能反复取消进行中的请求。
        const target = requested;
        syncing = true;
        void refreshChat(client, owner, id).finally(() => {
          syncing = false;
          if (requested > target && requested > revision()) schedule();
        });
      }, 64);
    }
    const unsubscribe = subscribeToChat(
      owner,
      id,
      revision,
      (event) => {
        if (event.type === 'CHANGE') {
          if (event.revision <= revision() || event.revision <= requested) return;
          requested = event.revision;
          schedule();
        } else if (event.runId && event.text) {
          const { runId, revision: version, text } = event;
          setDraft((previous) => ({
            runId,
            revision: version,
            text:
              previous?.runId === runId && previous.revision === version
                ? previous.text + text
                : text,
          }));
        }
      },
      (next) => {
        setStatus(next);
        if (next === 'reconnecting' && !syncing) requested = revision();
        if (next === 'blocked') {
          void client.invalidateQueries({ queryKey: authKeys.session() });
          void refreshChat(client, owner, id);
        }
      },
    );
    return () => {
      closed = true;
      unsubscribe();
      window.clearTimeout(flush);
    };
  }, [client, id, owner, ready, subscription]);
  async function retry() {
    const response = await detail.refetch();
    if (response.isSuccess && status === 'blocked') {
      setStatus('reconnecting');
      setSubscription((value) => value + 1);
    }
  }
  const streaming =
    draft &&
    draft.revision === detail.data?.conversation.revision &&
    detail.data?.runs.some((run) => run.id === draft.runId && run.status === 'RUNNING')
      ? draft
      : undefined;
  return { detail, status, streaming, retry };
}

export type ComposerDraft = { text: string; artifactId?: string };
export type PendingMessage = { chat: string; request: AgentMessageRequest; failure?: string };
export function useComposers() {
  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  const [pending, setPending] = useState<PendingMessage[]>([]);
  function change(chat: string, value: ComposerDraft) {
    setDrafts((old) => ({ ...old, [chat]: value }));
  }
  return { drafts, pending, change, setPending };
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
    setPending((old) => [...old, { chat, request }]);
    change(chat, { text: '' });
    send.mutate(request);
  }
  function retry(request: AgentMessageRequest) {
    setPending((old) =>
      old.map((item) =>
        item.request.clientMessageId === request.clientMessageId ? { chat, request } : item,
      ),
    );
    send.mutate(request);
  }
  return {
    draft,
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
