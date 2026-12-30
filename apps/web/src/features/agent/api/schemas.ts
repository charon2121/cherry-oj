import { z } from 'zod';

import { finishedCountsSchema } from '@/features/problems/api/verification-api';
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
  AgentVerificationResult,
} from '@/generated/api';
import {
  agentActionStatusValues,
  agentAutonomyValues,
  agentAvatarValues,
  agentDeliveryValues,
  agentDriverStatusValues,
  agentEventTypeValues,
  agentRoleValues,
  agentRunStatusValues,
  agentScopeValues,
  agentTriggerKindValues,
  driverLimits,
  languageIdPattern,
  verificationKindValues,
  verificationTargetValues,
  verificationVerdictValues,
} from '@/generated/states';

const id = z.string().uuid();
const count = z.number().int().nonnegative();
const time = z.iso.datetime({ offset: true });
const text = z.string();
const toolName = text.regex(/^[a-z][a-z0-9_]{0,63}$/);
const digest = text.regex(/^[a-f0-9]{64}$/);
export const dataVerificationSchema = z
  .strictObject({
    runId: id,
    kind: z.enum(verificationKindValues),
    target: z.enum(verificationTargetValues),
    passed: z.boolean(),
    stale: z.boolean(),
    counts: finishedCountsSchema,
    coverage: z
      .strictObject({
        originalTotal: count,
        originalOrdinals: z.array(count.max(driverLimits.cases)).max(driverLimits.cases),
        changedOrdinals: z.array(count.min(1).max(driverLimits.cases)).max(driverLimits.cases),
        verdictCounts: z.partialRecord(z.enum(verificationVerdictValues), count),
        unchangedRounds: count,
        fullBatch: z.boolean(),
      })
      .exactOptional(),
    failedOrdinals: z.array(z.int().positive().max(driverLimits.cases)).max(driverLimits.cases),
    reason: text.nullable(),
  })
  .refine(
    ({ counts: c, passed, stale, target, failedOrdinals, reason, coverage }) =>
      (!coverage ||
        ((target !== 'EXAMPLES'
          ? !coverage.originalOrdinals.length &&
            !coverage.changedOrdinals.length &&
            coverage.fullBatch
          : coverage.originalTotal > 0 &&
            coverage.originalTotal <= driverLimits.cases &&
            coverage.originalOrdinals.length === c.total &&
            coverage.originalOrdinals.every((n) => n <= coverage.originalTotal) &&
            coverage.changedOrdinals.every((n) => coverage.originalOrdinals.includes(n)) &&
            (!coverage.fullBatch ||
              (coverage.originalTotal === c.total &&
                coverage.originalOrdinals.every((n, i) => n === i + 1)))) &&
          Object.values(coverage.verdictCounts).reduce((sum, n) => sum + n, 0) <= c.total)) &&
      c.total > 0 &&
      c.total <= (target === 'EXAMPLES' ? driverLimits.cases : driverLimits.formal) &&
      (stale
        ? !passed || (target === 'CANDIDATE' && c.passed === c.total && !!reason)
        : passed === (c.passed === c.total && coverage?.fullBatch !== false) &&
          (!passed || reason === null)) &&
      failedOrdinals.length === (target === 'EXAMPLES' ? c.executed - c.passed : 0) &&
      failedOrdinals.every((n, i) => n <= c.total && (i === 0 || n > failedOrdinals[i - 1]!)),
  ) satisfies z.ZodType<AgentVerificationResult>;

export const driverVerificationSchema = z
  .strictObject({
    status: z.enum(agentDriverStatusValues),
    attempts: count.max(driverLimits.attempts),
    passed: count.max(driverLimits.checks),
    total: count.max(driverLimits.checks),
    reason: text.max(driverLimits.reasonLength).nullable(),
    edge: finishedCountsSchema.exactOptional(),
    formal: finishedCountsSchema.exactOptional(),
  })
  .refine(
    ({ edge, formal, total, passed }) =>
      (!edge && !formal) ||
      (!!edge &&
        !!formal &&
        edge.total + formal.total === total &&
        edge.passed + formal.passed === passed &&
        edge.total <= 2 * driverLimits.cases &&
        formal.total <= 2 * driverLimits.formal),
  )
  .refine(
    (value) =>
      value.passed <= value.total &&
      (value.status !== 'PASSED' ||
        (value.total > 0 && value.passed === value.total && value.reason === null)),
  );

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
  enabled: z.boolean(),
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
  workspace: z
    .object({
      version: count.min(1),
      plan: text.min(1),
      requirements: z.array(text.min(1)),
      progress: text,
      delivery: z.enum(agentDeliveryValues),
      problemId: id.nullable(),
      testcaseCount: count.max(driverLimits.formal),
      limitsReady: z.boolean(),
      ready: z.boolean(),
      published: z.boolean(),
      checkedAt: time.nullable(),
      targetLanguageIds: z.array(text.regex(languageIdPattern)).max(32).nullable(),
      dataVerification: dataVerificationSchema.exactOptional(),
      sourceSequences: z.array(count.min(1)).exactOptional(),
      waiting: z.strictObject({ reason: text.min(1), deadline: time }).exactOptional(),
      languages: z
        .array(
          z.object({
            languageId: text.regex(languageIdPattern),
            displayName: text.min(1),
            configured: z.boolean(),
            limitsReady: z.boolean(),
            online: z.boolean(),
            ready: z.boolean(),
            reason: text.nullable(),
            driverVerification: driverVerificationSchema.exactOptional(),
          }),
        )
        .max(32),
    })
    .exactOptional(),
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
