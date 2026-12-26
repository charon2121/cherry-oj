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
  agentAvatarValues,
  agentEventTypeValues,
  agentRoleValues,
  agentRunStatusValues,
  agentTriggerKindValues,
} from '@/generated/states';

const id = z.string().uuid();
const count = z.number().int().nonnegative();
const time = z.iso.datetime({ offset: true });
const text = z.string();
const toolName = text.regex(/^[a-z][a-z0-9_]{0,63}$/);
const digest = text.regex(/^[a-f0-9]{64}$/);

export const configSchema = z
  .object({
    enabled: z.boolean(),
    tasksEnabled: z.boolean(),
    baseUrl: z
      .url({ protocol: /^https$/ })
      .max(1024)
      .nullable(),
    model: text.regex(/^[!-~]{1,128}$/).nullable(),
    hasApiKey: z.boolean(),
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
  .refine(
    (config) =>
      config.hasApiKey === (config.baseUrl !== null) &&
      config.hasApiKey === (config.model !== null) &&
      (!config.enabled || (config.tasksEnabled && config.hasApiKey)),
  ) satisfies z.ZodType<AgentConfig>;
export const botSchema = z.object({
  id,
  name: text,
  avatar: z.enum(agentAvatarValues),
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
  title: text,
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
export const eventSchema = z
  .object({
    type: z.enum(agentEventTypeValues),
    conversationId: id,
    revision: count,
    runId: id.nullable(),
    text: text.nullable(),
  })
  .refine((event) =>
    event.type === 'CHANGE'
      ? event.text === null && event.runId === null
      : event.runId !== null && event.text !== null,
  ) satisfies z.ZodType<AgentEvent>;
