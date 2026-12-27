import { z } from 'zod';

import type {
  AgentActionDetail,
  AgentArtifactDetail,
  AgentBot,
  AgentConfig,
  AgentConversation,
  AgentDetail,
  AgentEvent,
  AgentMemory,
  AgentMessage,
  AgentTrigger,
} from '@/generated/api';
import {
  agentActionStatusValues,
  agentAutonomyValues,
  agentAvatarValues,
  agentEventTypeValues,
  agentRoleValues,
  agentRunStatusValues,
  agentScopeValues,
  agentTriggerKindValues,
} from '@/generated/states';

const id = z.string().uuid();
const count = z.number().int().nonnegative();
const time = z.iso.datetime({ offset: true });
const text = z.string();
const toolName = text.regex(/^[a-z][a-z0-9_]{0,63}$/);
const digest = text.regex(/^[a-f0-9]{64}$/);

const endpoint = z.url({ protocol: /^https$/ }).max(1024);
const modelId = text.regex(/^[!-~]{1,128}$/);
const connection = z
  .object({
    id,
    name: text.min(1).refine((v) => [...v].length <= 60),
    baseUrl: endpoint,
    model: modelId,
    hasApiKey: z.boolean(),
    available: z.boolean(),
  })
  .refine((c) => !c.available || c.hasApiKey);

export const configSchema = z
  .object({
    enabled: z.boolean(),
    tasksEnabled: z.boolean(),
    baseUrl: endpoint.nullable(),
    model: modelId.nullable(),
    hasApiKey: z.boolean(),
    connections: z.array(connection).max(32),
    defaultConnectionId: id.nullable(),
    version: count,
    sandboxEnabled: z.boolean(),
    tools: z.array(
      z.object({
        name: toolName,
        label: text,
        group: text,
        description: text,
        approval: z.boolean(),
      }),
    ),
  })
  .refine((config) => {
    const current = config.connections.find((c) => c.id === config.defaultConnectionId);
    return (
      new Set(config.connections.map((c) => c.id)).size === config.connections.length &&
      (config.connections.length === 0 ? config.defaultConnectionId === null : !!current) &&
      config.baseUrl === (current?.baseUrl ?? null) &&
      config.model === (current?.model ?? null) &&
      config.hasApiKey === !!current?.hasApiKey &&
      config.enabled === (config.tasksEnabled && !!current?.available)
    );
  }) satisfies z.ZodType<AgentConfig>;
export const botSchema = z.object({
  id,
  name: text,
  avatar: z.enum(agentAvatarValues),
  avatarFileId: id.nullable(),
  connectionId: id.nullable(),
  autonomy: z.enum(agentAutonomyValues),
  scope: z.enum(agentScopeValues),
  conversationId: id,
  instructions: text,
  tools: z.array(toolName),
  memoryEnabled: z.boolean(),
  maxSteps: count.min(1).max(32),
  tokenBudget: count.min(1024).max(500000),
  version: count,
  updatedAt: time,
}) satisfies z.ZodType<AgentBot>;
export const conversationSchema = z.object({
  id,
  botId: id,
  lastMessage: text.nullable(),
  lastMessageAt: time.nullable(),
  unreadCount: count,
  revision: count,
  updatedAt: time,
  active: z.boolean(),
  needsApproval: z.boolean(),
}) satisfies z.ZodType<AgentConversation>;
export const messageSchema = z.object({
  id,
  sequence: count.min(1),
  role: z.enum(agentRoleValues),
  text,
  clientMessageId: id.nullable(),
  artifactId: id.nullable(),
  runId: id.nullable(),
  createdAt: time,
}) satisfies z.ZodType<AgentMessage>;
const run = z.object({
  id,
  parentId: id.nullable(),
  objective: text,
  status: z.enum(agentRunStatusValues),
  steps: count,
  inputTokens: count,
  outputTokens: count,
  createdAt: time,
  updatedAt: time,
});
const action = z.object({
  id,
  runId: id,
  tool: toolName,
  status: z.enum(agentActionStatusValues),
  summary: text,
  digest: digest.nullable(),
  approved: z.boolean().nullable(),
  decidedAt: time.nullable(),
  problemId: id.nullable(),
  jobId: id.nullable(),
  attemptNo: count.min(1).max(3),
  createdAt: time,
  updatedAt: time,
});
export const actionSchema = z.object({
  action,
  arguments: text,
  baseline: text.nullable(),
  result: text.nullable(),
  edit: z
    .object({ fields: z.array(text), version: count, reverted: z.boolean() })
    .nullish()
    .default(null),
}) satisfies z.ZodType<AgentActionDetail>;
const artifact = z.object({ id, runId: id, title: text, createdAt: time });
export const artifactSchema = z.object({
  artifact,
  content: text,
}) satisfies z.ZodType<AgentArtifactDetail>;
export const memorySchema = z.object({
  id,
  text,
  version: count,
  updatedAt: time,
}) satisfies z.ZodType<AgentMemory>;
export const triggerSchema = z.object({
  id,
  kind: z.enum(agentTriggerKindValues),
  instruction: text,
  dueAt: time.nullable(),
  lastFiredAt: time.nullable(),
  createdAt: time,
}) satisfies z.ZodType<AgentTrigger>;
export const detailSchema = z.object({
  conversation: conversationSchema,
  messages: z.array(messageSchema).max(100),
  hasEarlier: z.boolean(),
  runs: z.array(run),
  actions: z.array(action),
  artifacts: z.array(artifact),
  triggers: z.array(triggerSchema),
}) satisfies z.ZodType<AgentDetail>;
export const eventSchema = z.strictObject({
  type: z.enum(agentEventTypeValues),
  conversationId: id,
  revision: count,
}) satisfies z.ZodType<AgentEvent>;
