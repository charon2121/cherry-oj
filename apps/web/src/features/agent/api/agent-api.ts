import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';

import type {
  AgentBotCopy,
  AgentBotEnabled,
  AgentBotRequest,
  AgentBotUpdate,
  AgentConnectionRequestWritable,
  AgentDecision,
  AgentDetail,
  AgentMessageRequest,
  AgentReadRequest,
  AgentTriggerRequest,
  AvatarUpload,
} from '@/generated/api';
import {
  ApiError,
  type ApiPath,
  requestBytes,
  requestJson,
  requestVoid,
} from '@/lib/api/api-client';
import { withCsrf } from '@/lib/api/csrf';

import {
  actionSchema,
  artifactSchema,
  botSchema,
  configSchema,
  conversationSchema,
  detailSchema,
  memorySchema,
  messageSchema,
  triggerSchema,
} from './schemas';

const base = '/api/admin/agent';
// 只有暂时性的网络或服务错误允许继续展示已加载的本人数据。
export function canKeepChat(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.kind === 'network' || error.kind === 'timeout' || (error.status ?? 0) >= 500)
  );
}

const profilePath = (id: string) => `${base}/connections/${encodeURIComponent(id)}` as const;
const botPath = (id: string) => `${base}/bots/${encodeURIComponent(id)}` as const;
export const chatPath = (id: string) => `${base}/conversations/${encodeURIComponent(id)}` as const;

function write<T>(
  owner: string,
  method: 'POST' | 'PUT' | 'DELETE',
  path: ApiPath,
  body: object | undefined,
  schema: z.ZodType<T>,
) {
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(path, schema, {
          csrfToken,
          expectedUserId: owner,
          method,
          ...(body ? { body } : {}),
        })
      ).data,
  );
}
function change(owner: string, method: 'POST' | 'PUT' | 'DELETE', path: ApiPath, body?: object) {
  return withCsrf((csrfToken) =>
    requestVoid(path, { csrfToken, expectedUserId: owner, method, ...(body ? { body } : {}) }),
  );
}
function read<T>(owner: string, path: ApiPath, schema: z.ZodType<T>, version?: string) {
  return queryOptions({
    queryKey: ['agent', owner, path, version] as const,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      (await requestJson(path, schema, { expectedUserId: owner, signal })).data,
  });
}
// 两次查询之间可能有新的消息到达。合并连续的窗口，只有发生断层才重新从最近一页向前加载。
export function mergeHistory(old: AgentDetail | undefined, page: AgentDetail): AgentDetail {
  if (!old || old.conversation.id !== page.conversation.id) return page;
  const latest = old.conversation.revision > page.conversation.revision ? old : page;
  const previous = latest === page ? old : page;
  if (!previous.messages.length) return latest;
  if (!latest.messages.length)
    return { ...latest, messages: previous.messages, hasEarlier: previous.hasEarlier };
  const start = latest.messages[0]!.sequence;
  if (previous.messages.at(-1)!.sequence < start - 1) return latest;
  const rows = new Map([...previous.messages, ...latest.messages].map((m) => [m.sequence, m]));
  const messages = [...rows.values()].sort((a, b) => a.sequence - b.sequence);
  return { ...latest, messages, hasEarlier: messages[0]!.sequence > 1 };
}
// 向前翻页只补齐消息。翻页请求可能恰好读到新版本，却不含这一版最新的回复。
export function prependHistory(current: AgentDetail, page: AgentDetail): AgentDetail {
  if (current.conversation.id !== page.conversation.id) return current;
  return mergeHistory(
    { ...current, messages: page.messages, hasEarlier: page.hasEarlier },
    current,
  );
}
function detailQuery(owner: string, id: string) {
  const queryKey = ['agent', owner, chatPath(id)] as const;
  return queryOptions({
    queryKey,
    gcTime: 0,
    queryFn: async ({ client, signal }): Promise<AgentDetail> => {
      const { data } = await requestJson(chatPath(id), detailSchema, {
        expectedUserId: owner,
        signal,
      });
      if (data.conversation.id !== id) throw new ApiError('对话编号不匹配。', { kind: 'contract' });
      return mergeHistory(client.getQueryData<AgentDetail>(queryKey), data);
    },
  });
}
const files = '/api/admin/files';
const avatarSchema = z.object({ id: z.string().uuid() }) satisfies z.ZodType<AvatarUpload>;
export const agentQueries = {
  avatar: (owner: string, id: string) =>
    queryOptions({
      queryKey: ['agent', owner, 'avatar', id] as const,
      gcTime: 0,
      staleTime: Infinity,
      queryFn: async ({ signal }) => {
        const mediaType = 'image/png';
        const bytes = await requestBytes(
          `${files}/${encodeURIComponent(id)}`,
          2 * 1024 * 1024,
          signal,
          { mediaType, expectedUserId: owner },
        );
        return new Blob([bytes], { type: mediaType });
      },
    }),
  config: (owner: string) => ({
    ...read(owner, `${base}/config`, configSchema),
    refetchOnWindowFocus: 'always' as const,
  }),
  bots: (owner: string) => read(owner, `${base}/bots`, z.object({ items: z.array(botSchema) })),
  chats: (owner: string) =>
    read(owner, `${base}/conversations`, z.object({ items: z.array(conversationSchema) })),
  detail: detailQuery,
  memories: (owner: string, id: string) =>
    read(owner, `${botPath(id)}/memories`, z.object({ items: z.array(memorySchema) })),
  action: (owner: string, chat: string, id: string, version?: string) =>
    read(owner, `${chatPath(chat)}/actions/${id}`, actionSchema, version),
  artifact: (owner: string, chat: string, id: string) =>
    read(owner, `${chatPath(chat)}/artifacts/${id}`, artifactSchema),
};
export const agentApi = {
  createConnection: (owner: string, body: AgentConnectionRequestWritable) =>
    write(owner, 'POST', `${base}/connections`, body, configSchema),
  updateConnection: (owner: string, id: string, body: AgentConnectionRequestWritable) =>
    write(owner, 'PUT', profilePath(id), body, configSchema),
  setDefaultConnection: (owner: string, id: string, version: number) =>
    write(owner, 'PUT', `${profilePath(id)}/default`, { version }, configSchema),
  deleteConnection: (owner: string, id: string, version: number) =>
    write(owner, 'DELETE', `${profilePath(id)}?version=${version}`, undefined, configSchema),
  revert: (owner: string, chat: string, id: string, version: number) =>
    change(owner, 'POST', `${chatPath(chat)}/actions/${encodeURIComponent(id)}/revert`, {
      version,
    }),
  createBot: (owner: string, request: AgentBotRequest) =>
    write(owner, 'POST', `${base}/bots`, request, botSchema),
  editBot: (owner: string, id: string, request: AgentBotUpdate) =>
    write(owner, 'PUT', botPath(id), request, botSchema),
  setBotEnabled: (owner: string, id: string, request: AgentBotEnabled) =>
    write(owner, 'PUT', `${botPath(id)}/enabled`, request, botSchema),
  copyBot: (owner: string, id: string, request: AgentBotCopy) =>
    write(owner, 'POST', `${botPath(id)}/copy`, request, botSchema),
  clearBotHistory: (owner: string, id: string, version: number, revision: number) =>
    write(
      owner,
      'DELETE',
      `${botPath(id)}/history?version=${version}&revision=${revision}`,
      undefined,
      botSchema,
    ),
  deleteBot: (owner: string, id: string, version: number, revision: number) =>
    change(owner, 'DELETE', `${botPath(id)}?version=${version}&revision=${revision}`),
  uploadAvatar: (owner: string, image: Blob) =>
    write(owner, 'POST', `${files}/avatars`, image, avatarSchema),
  markRead: (owner: string, id: string, request: AgentReadRequest) =>
    change(owner, 'PUT', `${chatPath(id)}/read`, request),
  send: (owner: string, id: string, request: AgentMessageRequest) =>
    write(owner, 'POST', `${chatPath(id)}/messages`, request, messageSchema),
  earlier: async (owner: string, id: string, before: number) =>
    (await requestJson(`${chatPath(id)}?before=${before}`, detailSchema, { expectedUserId: owner }))
      .data,
  stop: (owner: string, chat: string, id: string) =>
    change(owner, 'POST', `${chatPath(chat)}/runs/${id}/stop`),
  decide: (owner: string, chat: string, id: string, request: AgentDecision) =>
    change(owner, 'POST', `${chatPath(chat)}/actions/${id}/decision`, request),
  remember: (owner: string, bot: string, text: string) =>
    write(owner, 'POST', `${botPath(bot)}/memories`, { text }, memorySchema),
  editMemory: (owner: string, bot: string, id: string, version: number, text: string) =>
    write(owner, 'PUT', `${botPath(bot)}/memories/${id}`, { text, version }, memorySchema),
  forget: (owner: string, bot: string, id: string, version: number) =>
    change(owner, 'DELETE', `${botPath(bot)}/memories/${id}?version=${version}`),
  trigger: (owner: string, chat: string, request: AgentTriggerRequest) =>
    write(owner, 'POST', `${chatPath(chat)}/triggers`, request, triggerSchema),
  removeTrigger: (owner: string, chat: string, id: string) =>
    change(owner, 'DELETE', `${chatPath(chat)}/triggers/${id}`),
};
