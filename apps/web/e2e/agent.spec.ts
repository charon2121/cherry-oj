/// <reference lib="dom" />

import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, type Route, test } from '@playwright/test';

import type {
  AgentAction,
  AgentBot,
  AgentBotCopy,
  AgentBotEnabled,
  AgentConfig,
  AgentConnection,
  AgentConnectionRequestWritable,
  AgentDecision,
  AgentDetail,
  AgentMemory,
  AgentMessageRequest,
  AgentTestDataGenerateArguments,
  AgentTriggerRequest,
} from '../src/generated/api/types.gen.js';
import { themeStorageKey } from '../src/lib/theme/preferences.js';

const owner = 'a8997e23-14b2-4118-810b-90e57909db21';
const now = '2026-12-25T00:00:00Z';
const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const headers = { 'X-Request-Id': requestId };
const csrf = 'csrf-token-that-is-long-enough';
const base = '/api/admin/agent';
const bot: AgentBot = {
  id: randomUUID(),
  enabled: true,
  name: '算法题助手',
  avatar: 'CODE',
  avatarFileId: null,
  connectionId: null,
  autonomy: 'COPILOT',
  scope: 'PRIVATE',
  conversationId: randomUUID(),
  instructions: '先核对题库，给出新题和样例。',
  maxSteps: 12,
  tokenBudget: 100000,
  memoryEnabled: true,
  version: 1,
  updatedAt: now,
  tools: ['catalog_statistics', 'problem_create'],
};
const firstConnection: AgentConnection = {
  id: randomUUID(),
  name: 'test-model',
  model: 'test-model',
  baseUrl: 'https://api.openai.com/v1',
  available: true,
  hasApiKey: true,
};
const config: AgentConfig = {
  defaultConnectionId: firstConnection.id,
  connections: [firstConnection],
  enabled: true,
  tasksEnabled: true,
  hasApiKey: true,
  baseUrl: firstConnection.baseUrl,
  version: 1,
  model: firstConnection.model,
  sandboxEnabled: false,
  tools: [
    {
      name: 'catalog_statistics',
      label: '查看题库分布',
      group: '运营',
      description: '按难度统计数量。',
      approval: false,
    },
    {
      name: 'problem_create',
      label: '创建私有题',
      group: '题目',
      description: '在题库新增草稿，默认仅管理员可见。',
      approval: true,
    },
  ],
};
const unconfigured = {
  defaultConnectionId: null,
  connections: [],
  enabled: false,
  hasApiKey: false,
  model: null,
  baseUrl: null,
  version: 0,
};
function openConversation(botId: string, preview: string | null = null): AgentDetail {
  return {
    conversation: {
      id: randomUUID(),
      botId,
      lastMessage: preview,
      lastMessageAt: preview ? now : null,
      unreadCount: 0,
      revision: 1,
      active: false,
      needsApproval: false,
      updatedAt: now,
    },
    messages: [],
    hasEarlier: false,
    runs: [],
    artifacts: [],
    triggers: [],
    actions: [],
  };
}
function startRun(detail: AgentDetail, objective: string, status: 'RUNNING' | 'WAITING') {
  const id = randomUUID();
  detail.runs.unshift({
    id,
    status,
    objective,
    parentId: null,
    steps: 1,
    inputTokens: 480,
    outputTokens: 42,
    createdAt: now,
    updatedAt: now,
  });
  detail.conversation.active = true;
  return id;
}
function ongoing(
  detail: AgentDetail,
  status: 'RUNNING' | 'WAITING' = 'RUNNING',
  objective = '准备一道整数加法题',
) {
  const id = startRun(detail, objective, status);
  detail.messages.push({
    id: randomUUID(),
    sequence: detail.messages.length + 1,
    role: 'USER',
    text: objective,
    clientMessageId: randomUUID(),
    artifactId: null,
    runId: id,
    createdAt: now,
  });
  return id;
}
function reply(detail: AgentDetail, text: string) {
  const run = detail.runs[0]!;
  run.status = 'COMPLETED';
  detail.conversation.active = false;
  detail.messages.push({
    id: randomUUID(),
    sequence: detail.messages.length + 1,
    role: 'ASSISTANT',
    text,
    clientMessageId: null,
    artifactId: null,
    runId: run.id,
    createdAt: now,
  });
  detail.conversation.revision++;
}
function proposal(detail: AgentDetail) {
  const runId = ongoing(detail, 'WAITING');
  detail.conversation.needsApproval = true;
  const action: AgentAction = {
    id: randomUUID(),
    runId,
    tool: 'problem_create',
    status: 'PENDING',
    summary: '创建私有题',
    attemptNo: 1,
    digest: 'a'.repeat(64),
    approved: null,
    decidedAt: null,
    problemId: null,
    jobId: null,
    createdAt: now,
    updatedAt: now,
  };
  detail.actions.push(action);
  detail.messages.push({
    id: randomUUID(),
    sequence: 2,
    role: 'ASSISTANT',
    text: '草稿已就绪。\n\n**A + B** · 读取两个整数，输出它们的和。\n\n<img src="https://invalid.example/unsafe">![图片](https://invalid.example/external)',
    clientMessageId: null,
    artifactId: null,
    runId,
    createdAt: now,
  });
  detail.artifacts.push({ id: randomUUID(), runId, title: 'A + B · C++ 参考解法', createdAt: now });
  return action;
}
function respond(route: Route, data: object, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    headers: { ...headers, ...(status === 202 ? { Location: base + '/conversations' } : {}) },
    json: { data, meta: { requestId } },
  });
}
function problem(route: Route, status: number, detail = '当前版本已变化。') {
  return route.fulfill({
    status,
    contentType: 'application/problem+json',
    headers,
    json: {
      status,
      type: 'about:blank',
      title: '需要重新核对',
      code: 'CONFLICT',
      detail,
      meta: { requestId },
    },
  });
}

async function mockAdmin(
  page: Page,
  options: { chats?: AgentDetail[]; bots?: AgentBot[]; connection?: Partial<AgentConfig> } = {},
) {
  const chats = options.chats ?? [openConversation(bot.id)];
  const bots = (options.bots ?? [bot]).map((item) => ({
    ...item,
    conversationId: chats.find((chat) => chat.conversation.botId === item.id)!.conversation.id,
  }));
  const captured = {
    bots,
    chats,
    connection: structuredClone({ ...config, ...options.connection }),
    updates: [] as AgentConnectionRequestWritable[],
    defaults: [] as string[],
    cleared: [] as number[],
    sent: [] as AgentMessageRequest[],
    contents: new Map<string, string>(),
    decisions: [] as AgentDecision[],
    memories: [] as AgentMemory[],
    unexpected: [] as string[],
    nextConflict: false,
    nextError: false,
    receipts: [] as { id: string; sequence: number }[],
    calls: 0,
  };
  await page.route('**/api/admin/problems?**', (route) =>
    route.fulfill({
      headers,
      json: {
        data: { items: [] },
        meta: {
          requestId,
          pagination: { kind: 'page', page: 1, size: 20, totalElements: 0, totalPages: 0 },
        },
      },
    }),
  );
  await page.route('**/api/admin/judging/judge-nodes', (route) => respond(route, { items: [] }));
  await page.route('**/api/auth/session', (route) =>
    respond(route, {
      authenticated: true,
      user: {
        id: owner,
        username: 'root-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: now,
        updatedAt: now,
        rowVersion: 0,
      },
    }),
  );
  await page.route('**/api/auth/csrf', (route) =>
    respond(route, { token: csrf, headerName: 'X-CSRF-Token' }),
  );
  await page.route('**/api/admin/agent/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname.slice(base.length),
      method = req.method();
    const read = method === 'GET';
    expect(req.headers()['x-expected-user-id']).toBe(owner);
    if (!read) expect(req.headers()['x-csrf-token']).toBe(csrf);
    const noContent = () => route.fulfill({ status: 204, headers });
    if (path === '/config' && read) return respond(route, captured.connection);
    if (path === '/connections' || path.startsWith('/connections/')) {
      const current = captured.connection;
      const id = path.split('/')[2];
      const previous = current.connections.find((row) => row.id === id);
      if (id && !previous) return problem(route, 404);
      if (path.endsWith('/default')) {
        if (!previous) return problem(route, 404);
        expect(method).toBe('PUT');
        expect(req.postDataJSON()).toEqual({ version: current.version });
        current.defaultConnectionId = previous.id;
        captured.defaults.push(previous.id);
      } else if (method === 'DELETE') {
        expect(url.searchParams.get('version')).toBe(String(current.version));
        if (bots.some((row) => row.connectionId === id)) {
          return problem(route, 409, '还有 Bot 固定使用此模型，请先为它们切换模型。');
        }
        if (id === current.defaultConnectionId) {
          expect(current.connections).toHaveLength(1);
          current.defaultConnectionId = null;
        }
        captured.cleared.push(current.version);
        current.connections = current.connections.filter((row) => row.id !== id);
      } else {
        expect(method).toBe(id ? 'PUT' : 'POST');
        const update = req.postDataJSON() as AgentConnectionRequestWritable;
        captured.updates.push(update);
        if (update.version !== current.version) return problem(route, 409);
        const { name, baseUrl, model, reuseFromId } = update;
        const value = { name, baseUrl, model, hasApiKey: true, available: true };
        if (previous) {
          expect(reuseFromId).toBeUndefined();
          Object.assign(previous, value);
        } else {
          if (reuseFromId) {
            expect(update.apiKey).toBe('');
            expect(current.connections.find((row) => row.id === reuseFromId)?.baseUrl).toBe(
              baseUrl,
            );
          } else expect(update.apiKey).not.toBe('');
          const created = { id: randomUUID(), ...value };
          current.connections.push(created);
          current.defaultConnectionId ??= created.id;
        }
      }
      const selected = current.connections.find((row) => row.id === current.defaultConnectionId);
      Object.assign(current, {
        enabled: current.tasksEnabled && !!selected?.available,
        baseUrl: selected?.baseUrl ?? null,
        hasApiKey: !!selected?.hasApiKey,
        model: selected?.model ?? null,
        version: current.version + 1,
      });
      return respond(route, current);
    }
    if (path === '/bots' && read) return respond(route, { items: bots });
    const lifecycle = /^\/bots\/([a-f0-9-]+)(?:\/(history|copy|enabled))?$/.exec(path);
    if (lifecycle && (lifecycle[2] || method === 'DELETE')) {
      const original = bots.find((b) => b.id === lifecycle[1]);
      const chat = chats.find((c) => c.conversation.id === original?.conversationId);
      if (!original || !chat) return problem(route, 404);
      if (lifecycle[2] === 'copy') {
        expect(method).toBe('POST');
        const body = req.postDataJSON() as AgentBotCopy;
        expect(body).toEqual({ version: original.version, name: expect.any(String) });
        const fresh = openConversation(randomUUID());
        const copy = {
          ...original,
          id: fresh.conversation.botId,
          conversationId: fresh.conversation.id,
          name: body.name,
          version: 0,
          enabled: true,
        };
        chats.unshift(fresh);
        bots.unshift(copy);
        return respond(route, copy);
      }
      if (lifecycle[2] === 'enabled') {
        expect(method).toBe('PUT');
        const body = req.postDataJSON() as AgentBotEnabled;
        expect(body).toEqual({ version: original.version, enabled: !original.enabled });
        original.enabled = body.enabled;
        original.version++;
        chat.conversation.revision++;
        return respond(route, original);
      }
      expect(method).toBe('DELETE');
      expect(url.searchParams.get('version')).toBe(String(original.version));
      if (url.searchParams.get('revision') !== String(chat.conversation.revision))
        return problem(route, 409, '聊天已变化，请重新核对。');
      if (lifecycle[2] === 'history') {
        const fresh = openConversation(original.id);
        fresh.triggers = chat.triggers;
        chats.splice(chats.indexOf(chat), 1, fresh);
        original.conversationId = fresh.conversation.id;
        original.version++;
        return respond(route, original);
      }
      bots.splice(bots.indexOf(original), 1);
      chats.splice(chats.indexOf(chat), 1);
      return noContent();
    }
    if (path === '/bots' || /^\/bots\/[a-f0-9-]+$/.test(path)) {
      expect(req.postDataJSON()).not.toHaveProperty('enabled');
      const item = {
        ...(req.postDataJSON() as AgentBot),
        enabled: true,
        id: method === 'PUT' ? path.split('/')[2]! : randomUUID(),
        updatedAt: now,
        version: 2,
      };
      const index = bots.findIndex((b) => b.id === item.id);
      if (index >= 0) {
        item.enabled = bots[index]!.enabled;
        item.conversationId = bots[index]!.conversationId;
        bots[index] = item;
      } else {
        const chat = openConversation(item.id);
        item.conversationId = chat.conversation.id;
        chats.unshift(chat);
        bots.unshift(item);
      }
      return respond(route, item);
    }
    if (path === '/conversations' && read)
      return respond(route, {
        items: chats.map((c) => {
          const last = c.messages.at(-1);
          return last
            ? {
                ...c.conversation,
                lastMessage: last.text.slice(0, 100),
                lastMessageAt: last.createdAt,
              }
            : c.conversation;
        }),
      });
    if (path === '/events') {
      captured.calls++;
      const body = chats
        .map(
          ({ conversation }) =>
            'data:' +
            JSON.stringify({
              conversationId: conversation.id,
              revision: conversation.revision,
              type: 'CHANGE',
            }) +
            '\n\n',
        )
        .join('');
      return route.fulfill({
        contentType: 'text/event-stream',
        headers,
        body: body || ': connected\n\n',
      });
    }
    if (path.includes('/memories')) {
      if (read) return respond(route, { items: captured.memories });
      const note = captured.memories.find((m) => path.endsWith(m.id));
      if (method === 'DELETE' && note) {
        expect(url.searchParams.get('version')).toBe(String(note.version));
        captured.memories.splice(captured.memories.indexOf(note), 1);
        return noContent();
      }
      const value = {
        id: note?.id ?? randomUUID(),
        version: (note?.version ?? 0) + 1,
        updatedAt: now,
        text: (req.postDataJSON() as { text: string }).text,
      };
      if (note) Object.assign(note, value);
      else captured.memories.push(value);
      return respond(route, value);
    }
    const d = chats.find((c) => path.split('/')[2] === c.conversation.id);
    if (!d) {
      captured.unexpected.push(path);
      return route.abort();
    }
    const touch = () => {
      d.conversation.revision++;
    };
    if (path.endsWith('/read')) {
      expect(method).toBe('PUT');
      const { sequence } = req.postDataJSON() as { sequence: number };
      captured.receipts.push({ id: d.conversation.id, sequence });
      d.conversation.unreadCount = d.messages.filter(
        (item) => item.sequence > sequence && item.role !== 'USER',
      ).length;
      touch();
      return noContent();
    }
    if (path.endsWith('/messages')) {
      const body = req.postDataJSON() as AgentMessageRequest;
      captured.sent.push(body);
      if (captured.nextError) {
        captured.nextError = false;
        return problem(route, 503);
      }
      const m = {
        id: randomUUID(),
        sequence: d.messages.length + 1,
        role: 'USER' as const,
        runId: d.conversation.active ? d.runs[0]!.id : startRun(d, body.text, 'RUNNING'),
        artifactId: null,
        createdAt: now,
        ...body,
      };
      d.messages.push(m);
      touch();
      return respond(route, m, 202);
    }
    if (path.endsWith('/stop')) {
      d.runs[0]!.status = 'CANCELLED';
      d.conversation.active = false;
      touch();
      return noContent();
    }
    if (path.includes('/actions/')) {
      const action = d.actions.find((item) => path.includes(item.id))!;
      if (read)
        return respond(route, {
          action,
          result: null,
          baseline: null,
          arguments: JSON.stringify({
            codeMode: 'ACM',
            languageId: 'cpp',
            draft: JSON.stringify({
              slug: 'add-integers',
              title: '整数求和',
              statementMarkdown: '计算两个整数的和。',
            }),
          }),
        });
      const decision = req.postDataJSON() as AgentDecision;
      captured.decisions.push(decision);
      if (decision.approve && captured.nextConflict) {
        captured.nextConflict = false;
        return problem(route, 409);
      }
      action.status = decision.approve ? 'READY' : 'REJECTED';
      action.approved = decision.approve;
      action.updatedAt = new Date().toISOString();
      d.conversation.needsApproval = false;
      touch();
      return noContent();
    }
    if (path.includes('/artifacts/')) {
      const artifact = d.artifacts.find((item) => path.endsWith(item.id));
      if (!artifact) return problem(route, 404);
      return respond(route, {
        artifact,
        content: captured.contents.get(artifact.id) ?? 'int main() { return 0; }',
      });
    }
    if (path.includes('/triggers')) {
      if (method === 'DELETE') {
        d.triggers = [];
        touch();
        return noContent();
      }
      const item = {
        id: randomUUID(),
        ...(req.postDataJSON() as AgentTriggerRequest),
        lastFiredAt: null,
        createdAt: now,
      };
      d.triggers.push(item);
      touch();
      return respond(route, item);
    }
    if (path === '/conversations/' + d.conversation.id) {
      const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
      const messages = d.messages.filter((m) => m.sequence < before);
      return respond(route, {
        ...d,
        hasEarlier: messages.length > 100,
        messages: messages.slice(-100),
      });
    }
    captured.unexpected.push(path);
    return route.abort();
  });
  return captured;
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
}

test('@core 从后台创建 Bot，模型运行中可追发、换行、重试同一消息，并停止指定任务', async ({
  page,
}, info) => {
  const state = await mockAdmin(page, { bots: [], chats: [] });
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
  await page.goto('/admin');
  await page
    .getByRole('navigation', { name: '管理主导航' })
    .getByRole('link', { name: 'AI 助手' })
    .click();
  await page.getByRole('button', { name: '创建 Bot' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '名称' }).fill('运营小助手');
  await dialog.getByRole('textbox', { name: '工作指令' }).fill('帮我检查题库。');
  await dialog.getByRole('button', { name: '题目', exact: false }).click();
  const option = dialog.getByRole('checkbox', { name: /创建私有题/ });
  await option.press('Space');
  await expect(option).toBeChecked();
  await page.screenshot({ animations: 'disabled', path: info.outputPath('editor.png') });
  await dialog.getByRole('button', { name: '创建并对话' }).click();
  const text = page.getByRole('textbox', { name: '消息' });
  await expect(text).toBeEnabled();
  expect(state.bots[0]).toMatchObject({
    name: '运营小助手',
    tools: ['catalog_statistics', 'problem_create'],
  });
  await expect(page).toHaveURL(/\/admin\/agent\?chat=/);
  const detail = state.chats[0]!;
  ongoing(detail);
  detail.conversation.revision++;
  await page.reload();
  await expect(page.getByText(/^处理中$/)).toBeVisible();
  await text.fill('先看语言');
  await text.press('Shift+Enter');
  await text.pressSequentially('C++');
  await text.press('Enter');
  await text.fill('再看提交');
  await text.press('Enter');
  await expect.poll(() => state.sent.map((m) => m.text)).toEqual(['先看语言\nC++', '再看提交']);
  await expect(text).toBeFocused();
  await expect(page.getByRole('log').getByText(/已补充到|已归入|任务归属/)).toHaveCount(0);
  await expect(page.getByRole('log').getByText('再看提交', { exact: true })).toHaveCount(1);
  expect(Object.keys(state.sent[0]!).sort()).toEqual(['clientMessageId', 'text']);
  expect(state.sent[0]!.clientMessageId).not.toBe(state.sent[1]!.clientMessageId);
  state.nextError = true;
  await text.fill('请加上节点');
  await text.press('Enter');
  await page.getByRole('button', { name: '重试发送' }).click();
  await expect(page.getByRole('button', { name: '重试发送' })).toHaveCount(0);
  await expect.poll(() => state.sent.length).toBe(4);
  expect(state.sent[2]).toEqual(state.sent[3]);
  await expect(page.getByRole('log').getByText('请加上节点', { exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: '停止任务' }).click();
  await expect(page.getByRole('button', { name: '停止任务' })).toHaveCount(0);
  await expect(page.getByText(/^处理中$/)).toHaveCount(0);
  expect(state.chats[0]?.runs[0]?.status).toBe('CANCELLED');
  expect(state.unexpected).toEqual([]);
});

test('@core 任务处理期间不展示半句，完整消息在重连和刷新后仍只有一条', async ({ page }, info) => {
  const detail = openConversation(bot.id);
  ongoing(detail);
  reply(detail, '好。只用正整数，还是也考虑零和负数？');
  ongoing(detail, 'RUNNING', '都考虑。先给我一个适合课堂演示的例子。');
  const state = await mockAdmin(page, { chats: [detail] });
  const fragment = '我打算用两个正数';
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
  await page.goto('/admin/agent?chat=' + detail.conversation.id);
  const typing = page.getByText(/^处理中$/);
  await expect(typing).toBeVisible();
  // 每次模拟订阅只返回一个事件。下一次订阅发起时，上一次已完整读完。
  await expect.poll(() => state.calls).toBeGreaterThan(1);
  await expect(page.getByText(fragment)).toHaveCount(0);
  await expect(typing).toBeVisible();
  const input = page.getByRole('textbox', { name: '消息' });
  await input.fill('再来一组边界数据');
  const answer = '试试输入 −3 和 5，输出 2。接着把 5 换成 3，就能顺带讲到结果为零的情况。';
  const bubble = page.getByRole('log').getByText(answer, { exact: true });
  reply(detail, answer);
  await expect(bubble).toBeInViewport();
  await expect(typing).toHaveCount(0);
  await expect(input).toHaveValue('再来一组边界数据');
  await expect(input).toBeFocused();
  const calls = state.calls;
  await expect.poll(() => state.calls).toBeGreaterThan(calls);
  await expect(bubble).toHaveCount(1);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('conversation.png') });
  await page.reload();
  await expect(bubble).toHaveCount(1);
  await expect(page.getByText(fragment)).toHaveCount(0);
  await expect(typing).toHaveCount(0);
  expect(state.sent).toEqual([]);
});

test('窄屏长回复从首段开始读，翻看历史期间收到新消息不会跳到底部', async ({ page }) => {
  const detail = openConversation(bot.id);
  ongoing(detail);
  await mockAdmin(page, { chats: [detail] });
  await page.setViewportSize({ width: 320, height: 620 });
  await page.goto('/admin/agent?chat=' + detail.conversation.id);
  const typing = page.getByText(/^处理中$/);
  await expect(typing).toBeVisible();
  const paragraphs = Array.from(
    { length: 40 },
    (_, i) => `第 ${i + 1} 组，输入 ${i} 和 1，输出 ${i + 1}。`,
  );
  reply(detail, paragraphs.join('\n\n'));
  await expect(page.getByRole('log').getByText(paragraphs[0]!, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(
    page.getByRole('log').getByText(paragraphs.at(-1)!, { exact: true }),
  ).not.toBeInViewport();
  await noOverflow(page);

  const input = page.getByRole('textbox', { name: '消息' });
  await input.fill('最后一组改成负数');
  await input.press('Enter');
  await expect(
    page.getByRole('log').getByText('最后一组改成负数', { exact: true }),
  ).toBeInViewport();
  await expect(typing).toBeVisible();
  const excerpt = page.getByRole('log').getByText(paragraphs[12]!, { exact: true });
  await excerpt.scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: '回到最新' })).toBeVisible();
  const top = () => excerpt.evaluate((node) => node.getBoundingClientRect().top);
  const position = await top();
  const answer = '最后一组可以用 −39 和 1，输出 −38。';
  detail.conversation.unreadCount = 1;
  reply(detail, answer);
  const jump = page.getByRole('button', { name: /有新消息/ });
  await expect(jump).toBeInViewport();
  await expect(excerpt).toBeInViewport({ ratio: 1 });
  await expect.poll(top).toBe(position);
  const latest = page.getByRole('log').getByText(answer, { exact: true });
  await expect(latest).toHaveCount(1);
  await expect(latest).not.toBeInViewport();
  expect(detail.conversation.unreadCount).toBe(1);
  await jump.click();
  await expect.poll(() => detail.conversation.unreadCount).toBe(0);
  await expect(latest).toBeInViewport({ ratio: 1 });
  await expect(jump).toHaveCount(0);
});

for (const mobile of [true, false]) {
  test(
    mobile
      ? '@core 窄屏核对操作，过期后允许拒绝，产物可以附加'
      : '桌面核对完整内容，批准只提交所见摘要',
    async ({ page }, info) => {
      const detail = openConversation(bot.id);
      const action = proposal(detail);
      const state = await mockAdmin(page, { chats: [detail] });
      const remote: string[] = [];
      page.on('request', (req) => {
        if (req.url().includes('invalid.example')) remote.push(req.url());
      });
      if (mobile) await page.setViewportSize({ width: 320, height: 620 });
      else await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
      await page.goto('/admin/agent');
      if (mobile) await page.getByRole('link', { name: /算法题助手/ }).click();
      await expect(page.getByRole('log').getByText('草稿已就绪。', { exact: true })).toBeVisible();
      await expect(page.getByText(/^处理中$/)).toHaveCount(0);
      await noOverflow(page);
      await page.screenshot({ animations: 'disabled', path: info.outputPath('chat.png') });
      await page.getByRole('button', { name: '核对并审批' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('整数求和')).toBeVisible();
      await expect(dialog.getByText('计算两个整数的和。')).toBeVisible();
      await page.screenshot({ animations: 'disabled', path: info.outputPath('review.png') });
      await noOverflow(page);
      state.nextConflict = mobile;
      const approve = dialog.getByRole('button', { name: '批准执行' });
      await approve.click();
      if (mobile) {
        await expect(approve).toBeDisabled();
        await expect(dialog.getByText(/当前版本已变化/)).toBeVisible();
        await dialog.getByRole('button', { name: '拒绝' }).click();
      }
      await expect(dialog).toHaveCount(0);
      expect(state.decisions[0]).toEqual({ approve: true, digest: action.digest });
      expect(action.approved).toBe(!mobile);
      await page.getByRole('button', { name: 'A + B · C++ 参考解法' }).click();
      await expect(dialog.getByText('int main() { return 0; }')).toBeVisible();
      await dialog.getByRole('button', { name: '附加到消息' }).click();
      await page.getByRole('textbox', { name: '消息' }).fill('给出反例');
      await page.getByRole('button', { name: '发送消息' }).click();
      await expect.poll(() => state.sent[0]?.artifactId).toBe(detail.artifacts[0]!.id);
      expect(remote).toEqual([]);
      expect(state.unexpected).toEqual([]);
    },
  );
}

test('切换 Bot 不串草稿，长期记忆可编辑删除，节点订阅可以取消', async ({ page }, info) => {
  const other = { ...bot, id: randomUUID(), name: '运营助手', avatar: 'ACTIVITY' as const };
  const chats = [openConversation(bot.id), openConversation(other.id, '看一下判题节点')];
  const state = await mockAdmin(page, { bots: [bot, other], chats });
  await page.goto('/admin/agent');
  const text = page.getByRole('textbox', { name: '消息' });
  await text.fill('未发送的草稿');
  const dialog = page.getByRole('dialog');
  const contacts = page.getByRole('navigation', { name: '联系人列表' });
  await contacts.getByRole('link', { name: /运营助手/ }).click();
  await expect(page).toHaveURL(new RegExp(chats[1]!.conversation.id));
  await expect(text).toHaveValue('');
  await page.getByRole('button', { name: '对话详情' }).click();
  await dialog.getByRole('tab', { name: '记忆' }).click();
  const note = dialog.getByRole('textbox', { name: '添加记忆' });
  await note.fill('习惯用中文');
  await dialog.getByRole('button', { name: '保存记忆' }).click();
  await dialog.getByRole('button', { name: '编辑', exact: true }).click();
  await dialog.getByRole('textbox', { name: '编辑记忆' }).fill('偏好摘要');
  await dialog.getByRole('button', { name: '保存记忆' }).click();
  await expect(dialog.getByText('偏好摘要', { exact: true })).toBeVisible();
  await expect(note).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: '对话详情' }).click();
  await dialog.getByRole('tab', { name: '记忆' }).click();
  await dialog.getByRole('button', { name: '删除' }).click();
  await dialog.getByRole('button', { name: '确认删除' }).click();
  await expect(dialog.getByText('暂无记忆')).toBeVisible();
  await dialog.getByRole('tab', { name: '提醒' }).click();
  await dialog.getByRole('radio', { name: '节点注册' }).click();
  await dialog.getByRole('textbox', { name: '届时交给 Bot 的任务' }).fill('检查队列');
  await dialog.getByRole('button', { name: '订阅事件' }).click();
  await expect(dialog.getByText('检查队列', { exact: true })).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: info.outputPath('triggers.png') });
  await dialog.getByRole('button', { name: '取消订阅' }).click();
  await dialog.getByRole('button', { name: '确认取消订阅' }).click();
  await expect(dialog.getByText('暂无提醒或订阅')).toBeVisible();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await contacts.getByRole('link', { name: /算法题助手/ }).click();
  await expect(text).toHaveValue('未发送的草稿');
  expect(state.memories).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('未接入模型时明确显示状态，历史可查，不发送请求', async ({ page }) => {
  const detail = openConversation(bot.id);
  ongoing(detail);
  const state = await mockAdmin(page, { connection: unconfigured, chats: [detail] });
  await page.goto('/admin/agent');
  await expect(page.getByRole('textbox', { name: '消息' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '发送消息' })).toBeDisabled();
  await expect(page.getByRole('log').getByText('准备一道整数加法题')).toBeVisible();
  expect(state.sent).toEqual([]);
});

test('@core 应用前在审批框按组核对候选，只向助手提交所见摘要', async ({ page }, info) => {
  const detail = openConversation(bot.id);
  const action = proposal(detail);
  const problemId = randomUUID();
  const jobId = randomUUID();
  const testDataDigest = 'd'.repeat(64);
  Object.assign(action, { tool: 'testdata_apply', summary: '应用测试数据', problemId });
  const state = await mockAdmin(page, { chats: [detail] });
  await page.route('**/actions/' + action.id, (route) =>
    respond(route, {
      action,
      result: null,
      baseline: JSON.stringify({
        problemId,
        rowVersion: 3,
        candidateCount: 2,
        currentCount: 0,
        verified: false,
      }),
      arguments: JSON.stringify({ problemId, jobId, mode: 'APPEND', testDataDigest }),
    }),
  );
  let expired = true;
  const positions: number[] = [];
  await page.route(
    '**/api/admin/problems/' + problemId + '/authoring/jobs/' + jobId + '/candidate?*',
    (route) => {
      const request = route.request();
      expect(request.headers()['x-expected-user-id']).toBe(owner);
      const query = new URL(request.url()).searchParams;
      expect(query.get('testDataDigest')).toBe(testDataDigest);
      const ordinal = Number(query.get('ordinal'));
      positions.push(ordinal);
      if (expired) return problem(route, 409);
      return respond(route, {
        testDataDigest,
        names: ['first', 'second'],
        ordinal,
        input: ordinal === 1 ? '2 3\n' : '-2 42\n',
        output: ordinal === 1 ? '5\n' : '40\n',
      });
    },
  );
  await page.setViewportSize({ width: 320, height: 620 });
  await page.goto('/admin/agent');
  await page.getByRole('link', { name: /算法题助手/ }).click();
  await page.getByRole('button', { name: '核对并审批' }).click();
  const dialog = page.getByRole('dialog');
  const accept = dialog.getByRole('button', { name: '批准执行' });
  const reload = dialog.getByRole('button', { name: '重新核对数据' });
  await expect(reload).toBeVisible();
  await expect(dialog.getByText('追加 · 2 组候选')).toBeVisible();
  await expect(dialog.getByText(/候选数据未独立验题/)).toBeVisible();
  await dialog.getByRole('button', { name: '题目版本与数据指纹' }).click();
  await expect(dialog.getByText(testDataDigest, { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '题目版本与数据指纹' }).click();
  await expect(accept).toBeDisabled();
  expired = false;
  await reload.click();
  await expect(dialog.getByLabel('first.in 原文')).toHaveText('2 3\n');
  await dialog.getByRole('option', { name: /second/ }).click();
  await expect(dialog.getByLabel('second.out 原文')).toHaveText('40\n');
  await expect(dialog.getByLabel('first.in 原文')).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('candidate.png') });
  await accept.click();
  await expect(dialog).toHaveCount(0);
  expect(positions).toEqual([1, 1, 2]);
  expect(state.decisions).toEqual([{ approve: true, digest: action.digest }]);
  expect(state.sent).toEqual([]);
});

test('@core Bot 右键复制和键盘删除按联系人定位，原草稿和模型保留', async ({ page }, info) => {
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  const input = page.getByRole('textbox', { name: '消息' });
  await input.fill('留给原联系人的草稿');
  const original = page.getByRole('link', { name: /算法题助手/ });
  await original.click({ button: 'right' });
  await page.screenshot({ path: info.outputPath('contact-menu.png'), animations: 'disabled' });
  await page.getByRole('menuitem', { name: '复制 Bot' }).click();
  const name = page.getByRole('textbox', { name: '副本名称' });
  await expect(name).toHaveValue('算法题助手 副本');
  await name.fill('几何助手');
  await page.getByRole('button', { name: '创建副本' }).click();
  const copy = page.getByRole('link', { name: /几何助手/ });
  await expect(copy).toHaveAttribute('aria-current', 'page');
  await expect(input).toHaveValue('');
  await original.click();
  await expect(input).toHaveValue('留给原联系人的草稿');
  await copy.press('Shift+F10');
  await page.getByRole('menuitem', { name: '删除 Bot' }).click();
  const confirm = page.getByRole('alertdialog', { name: /^删除「几何助手」/ });
  await expect(confirm).toContainText('几何助手');
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(copy).toBeVisible();
  await expect(page.getByRole('button', { name: /的更多操作/ })).toHaveCount(0);
  await copy.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '删除 Bot' }).click();
  await confirm.getByRole('button', { name: '确认删除' }).click();
  await expect(copy).toHaveCount(0);
  await expect(input).toHaveValue('留给原联系人的草稿');
  await expect(original).toHaveAttribute('aria-current', 'page');
  expect(state.bots.map((b) => b.id)).toEqual([bot.id]);
  expect(state.cleared).toEqual([]);
  expect(state.sent).toEqual([]);
  await noOverflow(page);
});

test('停用 Bot 保留历史和未发草稿，重新启用后刷新仍可聊天', async ({ page }) => {
  const chat = openConversation(bot.id);
  ongoing(chat);
  reply(chat, '收到，已记录。');
  const state = await mockAdmin(page, { chats: [chat] });
  await page.goto('/admin/agent');
  const input = page.getByRole('textbox', { name: '消息' });
  await input.fill('先保留');
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '停用 Bot' }).click();
  await page.getByRole('button', { name: '确认停用' }).click();
  await expect(input).toBeDisabled();
  await expect(page.getByRole('button', { name: '发送消息' })).toBeDisabled();
  await expect(page.getByRole('link', { name: /算法题助手/ })).toContainText('已停用');
  await page.getByRole('button', { name: '启用 Bot' }).click();
  await page.getByRole('button', { name: '确认启用' }).click();
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('先保留');
  await input.clear();
  await page.reload();
  await expect(input).toBeEnabled();
  await expect(page.getByText('收到，已记录。', { exact: true }).last()).toBeVisible();
  expect(state.sent).toEqual([]);
});

test('清空 Bot 以确认时的聊天版本为准，冲突保留新消息，重试后不混入旧内容', async ({ page }) => {
  const chat = openConversation(bot.id);
  ongoing(chat);
  reply(chat, '这段聊天将清空');
  const state = await mockAdmin(page, { chats: [chat] });
  await page.goto('/admin/agent');
  const open = async () => {
    await page.getByRole('link', { name: /算法题助手/ }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: '清空聊天记录' }).click();
  };
  await open();
  const dialog = page.getByRole('alertdialog', { name: /^清空/ });
  const confirm = dialog.getByRole('button', { name: '确认清空' });
  await expect(confirm).toBeEnabled();
  reply(chat, '刚刚送达的回复');
  await expect(confirm).toBeDisabled();
  await expect(dialog).toContainText(/变化|更新|重新核对/);
  expect(state.chats[0]?.conversation.id).toBe(chat.conversation.id);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: /算法题助手/ })).toContainText('刚刚送达的回复');
  // 最后一次界面核对与服务端写入之间也可能收到新消息。
  await page.route(
    '**/bots/*/history?*',
    async (route) => {
      reply(chat, '在提交期间送达');
      await route.fallback();
    },
    { times: 1 },
  );
  await open();
  await confirm.click();
  await expect(dialog).toContainText(/变化|更新|重新核对/);
  await expect(confirm).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: /算法题助手/ })).toContainText('在提交期间送达');
  await open();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL('/admin/agent?chat=' + state.bots[0]!.conversationId);
  expect(state.bots[0]!.conversationId).not.toBe(chat.conversation.id);
  await expect(page.getByText(/这段聊天将清空|刚刚送达的回复|在提交期间送达/)).toHaveCount(0);
  await page.getByRole('textbox', { name: '消息' }).fill('新一轮');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect.poll(() => state.chats[0]?.messages.map((m) => m.text)).toEqual(['新一轮']);
});

test('另一页清空并删除 Bot 时，旧草稿、设置和会话不会再出现在当前页', async ({ page }) => {
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  const input = page.getByRole('textbox', { name: '消息' });
  await input.fill('旧会话的草稿');
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  const editor = page.getByRole('dialog');
  await expect(editor).toBeVisible();
  const fresh = openConversation(bot.id);
  state.chats.splice(0, 1, fresh);
  state.bots[0]!.version++;
  state.bots[0]!.conversationId = fresh.conversation.id;
  await expect(page).toHaveURL('/admin/agent?chat=' + fresh.conversation.id);
  await expect(editor).toHaveCount(0);
  await expect(input).toHaveValue('');
  state.chats.splice(0, 1);
  state.bots.splice(0, 1);
  await expect(page.getByRole('button', { name: '创建 Bot' })).toBeVisible();
  await expect(input).toHaveCount(0);
  await expect(page).toHaveURL('/admin/agent');
  expect(state.sent).toEqual([]);
});

test('窄屏 Bot 设置删除最后一位联系人后保留创建入口', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  await page.getByRole('link', { name: /算法题助手/ }).click();
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  const remove = page.getByRole('dialog').getByRole('button', { name: '删除 Bot' });
  await remove.scrollIntoViewIfNeeded();
  await noOverflow(page);
  await page.screenshot({
    path: info.outputPath('bot-settings-mobile.png'),
    animations: 'disabled',
  });
  await remove.click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText(bot.name);
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('bot-delete-mobile.png'), animations: 'disabled' });
  await confirm.getByRole('button', { name: '确认删除' }).click();
  await expect(page.getByRole('button', { name: '创建 Bot' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bot 设置' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: '创建 Bot' })).toBeVisible();
  expect(state.bots).toHaveLength(0);
  expect(state.chats).toHaveLength(0);
  expect(state.connection.connections).toHaveLength(1);
});

test('长表单和确认弹窗的滚动条与内容分开，窄屏仍可操作底部按钮', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1080, height: 700 });
  await mockAdmin(page);
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  const dialog = page.getByRole('dialog');
  const name = dialog.getByRole('textbox', { name: '名称' });
  await expect(name).toBeVisible();
  await dialog.screenshot({ path: info.outputPath('bot-scroll.png') });

  // 无头浏览器可能隐藏滚动条，直接测量控件与滚动区域内沿的间距。
  async function checkClearance(content: Locator) {
    // 弹窗刚挂载或视口刚缩小时，React Aria 会在后续渲染中更新可用高度。
    await expect(async () => {
      const layout = await content.evaluate((element) => {
        const body = element.closest('.modal__body, .alert-dialog__body');
        if (!body) throw new Error('未找到弹窗正文');
        const edge = body.getBoundingClientRect().left + body.clientWidth;
        return {
          scrollable: body.scrollHeight > body.clientHeight,
          horizontal: body.scrollWidth > body.clientWidth,
          gap: edge - element.getBoundingClientRect().right,
        };
      });
      expect(layout.scrollable).toBe(true);
      expect(layout.horizontal).toBe(false);
      expect(layout.gap).toBeGreaterThanOrEqual(12);
    }).toPass({ timeout: 3000 });
  }
  await checkClearance(name);
  await page.setViewportSize({ width: 320, height: 360 });
  await checkClearance(dialog.getByRole('textbox', { name: '工作指令' }));
  await expect(dialog.getByRole('button', { name: '保存设置' })).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: '删除 Bot' }).click();
  const confirm = page.getByRole('alertdialog');
  await page.setViewportSize({ width: 320, height: 300 });
  await checkClearance(confirm.getByText(/未完成的任务和审批将取消/));
  const cancel = confirm.getByRole('button', { name: '取消' });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await cancel.click();
  await expect(confirm).toHaveCount(0);
});

test('未修改 Bot 时不能误停任务，改动再撤销恢复原状态', async ({ page }) => {
  await mockAdmin(page);
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: '保存设置' });
  const instructions = dialog.getByRole('textbox', { name: '工作指令' });
  await expect(save).toBeDisabled();
  await instructions.fill('检查本周题库');
  await expect(dialog.getByRole('button', { name: '核对影响' })).toBeEnabled();
  await expect(dialog.getByText(/停止该 Bot/)).toBeVisible();
  await instructions.fill(bot.instructions);
  await expect(save).toBeDisabled();
  await expect(dialog.getByText(/停止该 Bot/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Bot 设置' })).toBeFocused();
});

test('后台读取出错时保留编辑内容，恢复后可从结果直接打开已创建的题目', async ({ page }) => {
  const detail = openConversation(bot.id);
  const action = proposal(detail);
  action.status = 'SUCCEEDED';
  action.approved = true;
  action.problemId = randomUUID();
  detail.conversation.needsApproval = false;
  await mockAdmin(page, { chats: [detail] });
  await page.goto('/admin/agent');
  const text = page.getByRole('textbox', { name: '消息' });
  await text.fill('未发送的补充说明');
  const link = page.getByRole('link', { name: '打开草稿' });
  await expect(link).toHaveAttribute('href', '/admin/problems/' + action.problemId);
  await expect(link).toHaveAttribute('target', '_blank');
  // 只送一次变更，后续重连持续失败，让手动重试独立于自动恢复。
  let notified = false;
  await page.route('**/api/admin/agent/events', (route) => {
    if (notified) return route.abort();
    notified = true;
    return route.fallback();
  });
  const path = '**/api/admin/agent/conversations/' + detail.conversation.id;
  await page.route(path, (route) => problem(route, 503));
  detail.conversation.revision++;
  const retry = page.getByRole('button', { name: '重新同步' });
  await expect(retry).toBeVisible({ timeout: 15000 });
  await expect(text).toHaveValue('未发送的补充说明');
  await expect(retry).toBeEnabled({ timeout: 15000 });
  await page.unroute(path);
  await retry.click();
  await expect(page.getByText('对话暂未同步')).toHaveCount(0);
  await expect(text).toHaveValue('未发送的补充说明');
});

test('首次添加自定义模型可直接填写服务商的模型 ID，保存不产生模型请求', async ({ page }, info) => {
  const state = await mockAdmin(page, { bots: [], chats: [], connection: unconfigured });
  const baseUrl = 'https://models.example.test/compat/v1';
  const requests: string[] = [];
  await page.route('https://models.example.test/**', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto('/admin/agent');
  await expect(page.getByRole('heading', { name: '接入你的模型' })).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: info.outputPath('start.png') });
  await page.getByRole('button', { name: '添加模型连接' }).click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  const custom = dialog.getByRole('radio', { name: '自定义服务' });
  const address = dialog.getByRole('textbox', { name: /接口地址/ });
  const model = dialog.getByRole('textbox', { name: /模型名/ });
  await custom.click();
  await expect(address).toHaveValue('');
  await expect(model).toHaveValue('');
  await address.fill(baseUrl);
  await model.fill('team/instruct-2026:fast');
  await dialog.getByRole('radio', { name: 'OpenAI' }).click();
  await expect(address).toHaveValue('https://api.openai.com/v1');
  await custom.click();
  await expect(address).toHaveValue(baseUrl);
  await expect(model).toHaveValue('team/instruct-2026:fast');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('custom.png') });
  await dialog.getByLabel('API Key', { exact: true }).fill(randomUUID());
  await dialog.getByRole('button', { name: '保存连接' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '创建 Bot' })).toBeVisible();
  expect(state.updates[0]).toMatchObject({ baseUrl, model: 'team/instruct-2026:fast', version: 0 });
  expect(state.sent).toEqual([]);
  expect(requests).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('@core 从 Bot 设置接入模型并保持创建草稿，密钥不会回填', async ({ page }, info) => {
  const state = await mockAdmin(page, { bots: [], chats: [], connection: unconfigured });
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
  await page.goto('/admin/agent');
  await expect(page.getByRole('button', { name: '添加模型连接' })).toBeVisible();
  await page.getByRole('button', { name: '创建 Bot' }).click();
  const editor = page.getByRole('dialog', { name: '创建 Bot' });
  const name = editor.getByRole('textbox', { name: '名称' });
  await name.fill('出题助理');
  const open = editor.getByRole('button', { name: /模型连接/ });
  await open.press('Enter');
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await expect(dialog.getByRole('textbox', { name: /接口地址/ })).toHaveValue(
    'https://api.openai.com/v1',
  );
  await expect(dialog.getByRole('textbox', { name: '模型名' })).toHaveValue('gpt-4.1-mini');
  await dialog.getByRole('button', { name: '保存连接' }).click();
  const input = dialog.getByLabel('API Key', { exact: true });
  await expect(input).toBeFocused();
  await expect(dialog.getByText('请填写 API Key。')).toBeVisible();
  const key = randomUUID();
  await input.fill(key);
  await expect(dialog.getByText('请填写 API Key。')).toHaveCount(0);
  await expect(input).toHaveAttribute('type', 'password');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('connection-light.png') });
  await input.press('Enter');
  await expect(editor).toBeVisible();
  await expect(name).toHaveValue('出题助理');
  await expect(open).toBeFocused();
  await expect(editor.getByRole('button', { name: /使用模型/ })).toContainText(
    '跟随默认 · gpt-4.1-mini',
  );
  expect(state.updates).toEqual([
    {
      version: 0,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: key,
      model: 'gpt-4.1-mini',
      name: 'gpt-4.1-mini',
    },
  ]);
  await editor.getByRole('button', { name: '创建并对话' }).click();
  const text = page.getByRole('textbox', { name: '消息' });
  await expect(text).toBeEnabled();
  await text.fill('尚未发送');
  const connection = page.getByRole('button', { name: /模型管理，默认模型/ });
  await connection.click();
  await dialog.getByRole('button', { name: '编辑 gpt-4.1-mini' }).click();
  await expect(input).toHaveValue('');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('connection-saved.png') });
  await dialog.getByRole('textbox', { name: '模型名' }).fill('other-model');
  await dialog.getByRole('button', { name: '保存连接' }).click();
  await expect(connection).toHaveAccessibleName('模型管理，默认模型 other-model');
  await expect(page.getByRole('button', { name: '当前模型 other-model' })).toContainText(
    'other-model',
  );
  expect(state.updates[1]).toEqual({
    version: 1,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    name: 'other-model',
    model: 'other-model',
  });
  await expect(text).toHaveValue('尚未发送');
  expect(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href])),
  ).not.toContain(key);
  expect(state.sent).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('@core 复用接口只引用原模型编号，返回 Bot 编辑器后自动选中新增模型', async ({ page }) => {
  const state = await mockAdmin(page, { bots: [], chats: [] });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: '创建 Bot' }).click();
  const editor = page.getByRole('dialog', { name: '创建 Bot' });
  await editor.getByRole('textbox', { name: '名称' }).fill('小助手');
  const manage = editor.getByRole('button', { name: '模型连接' });
  await manage.press('Enter');
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await dialog.getByRole('button', { name: '复用 test-model 接口' }).click();
  const key = dialog.getByLabel('API Key', { exact: true });
  const address = dialog.getByRole('textbox', { name: /接口地址/ });
  await expect(key).toHaveValue('');
  await expect(key).toHaveJSProperty('required', false);
  await address.fill('https://other.example.com/v1');
  await expect(key).toHaveJSProperty('required', true);
  await address.fill(firstConnection.baseUrl);
  const model = dialog.getByRole('textbox', { name: /模型名/ });
  await expect(model).toHaveValue('');
  await model.fill('team/custom');
  await dialog.getByRole('textbox', { name: '显示名称' }).fill('题面审核');
  await dialog.getByRole('button', { name: '保存连接' }).click();
  await expect(manage).toBeFocused();
  await expect(editor.getByRole('button', { name: /使用模型/ })).toContainText('题面审核');
  expect(state.updates).toEqual([
    {
      version: 1,
      name: '题面审核',
      model: 'team/custom',
      baseUrl: firstConnection.baseUrl,
      apiKey: '',
      reuseFromId: firstConnection.id,
    },
  ]);
  const added = state.connection.connections.find((item) => item.name === '题面审核');
  expect(added).toBeDefined();
  expect(state.connection.defaultConnectionId).toBe(firstConnection.id);
  await editor.getByRole('button', { name: '创建并对话' }).click();
  await expect(page.getByRole('textbox', { name: '消息' })).toBeEnabled();
  expect(state.bots[0]?.connectionId).toBe(added?.id);
  await page.getByRole('button', { name: /模型管理，默认模型 test-model/ }).click();
  await dialog.getByRole('button', { name: '编辑 题面审核' }).click();
  await expect(dialog.getByRole('button', { name: '清除连接' })).toBeDisabled();
  await expect(dialog.getByText(/请先为「小助手」改选模型/)).toBeVisible();
  expect(state.sent).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('新增模型保留默认值，切换至其他地址前先确认，原地址模型仍可选', async ({ page }, info) => {
  const state = await mockAdmin(page);
  await page.setViewportSize({ width: 320, height: 620 });
  await page.goto('/admin/agent');
  const manage = page.getByRole('button', { name: /模型管理，默认模型/ });
  await manage.click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await dialog.getByRole('button', { name: '添加模型' }).click();
  await dialog.getByRole('radio', { name: '自定义服务' }).click();
  const baseUrl = 'https://custom.example.com/v1';
  await dialog.getByRole('textbox', { name: /接口地址/ }).fill(baseUrl);
  await dialog.getByRole('textbox', { name: /模型名/ }).fill('custom-2');
  await dialog.getByRole('textbox', { name: '显示名称' }).fill('日常');
  await dialog.getByLabel('API Key', { exact: true }).fill(randomUUID());
  await dialog.getByRole('button', { name: '保存连接' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.connection.defaultConnectionId).toBe(firstConnection.id);
  await manage.click();
  await noOverflow(page);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('models-mobile.png') });
  const choose = dialog.getByRole('button', { name: '设为默认 日常' });
  await choose.click();
  const confirm = page.getByRole('alertdialog', { name: '切换默认模型？' });
  await expect(confirm).toContainText(baseUrl);
  await expect(confirm).toContainText('取消待审批操作、提醒和订阅');
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(confirm).toHaveCount(0);
  expect(state.defaults).toEqual([]);
  await choose.click();
  await confirm.getByRole('button', { name: '确认切换' }).click();
  await expect(dialog.getByRole('button', { name: '设为默认 test-model' })).toBeVisible();
  expect(state.defaults).toEqual([state.connection.connections.find((c) => c.name === '日常')?.id]);
  await dialog.getByRole('button', { name: '编辑 日常' }).click();
  await expect(dialog.getByRole('button', { name: '清除连接' })).toBeDisabled();
  await dialog.getByRole('button', { name: '返回模型列表' }).click();
  await dialog.getByRole('button', { name: '关闭' }).click();
  await expect(manage).toHaveAccessibleName(/模型管理，默认模型 日常/);
  expect(state.sent).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('达到 32 个模型后仍可按模型 ID 搜索、切换同地址默认和编辑', async ({ page }) => {
  const others = Array.from({ length: 31 }, (_, index) => ({
    ...firstConnection,
    id: randomUUID(),
    name: `模型${index}`,
    model: `service/m${index}`,
  }));
  const state = await mockAdmin(page, {
    connection: { connections: [firstConnection, ...others] },
  });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: /模型管理，默认模型/ }).click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await expect(dialog.getByRole('button', { name: '添加模型' })).toBeDisabled();
  await dialog.getByRole('searchbox', { name: '搜索模型' }).fill('service/m27');
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: '复用 模型27 接口' })).toBeDisabled();
  await dialog.getByRole('button', { name: '设为默认 模型27' }).click();
  await expect(dialog.getByRole('listitem')).toContainText('默认');
  expect(state.defaults).toEqual([others[27]?.id]);
  await dialog.getByRole('button', { name: '编辑 模型27' }).click();
  await expect(dialog.getByRole('textbox', { name: /模型名/ })).toHaveValue('service/m27');
  await dialog.getByRole('button', { name: '返回模型列表' }).click();
  await expect(dialog.getByRole('searchbox', { name: '搜索模型' })).toHaveValue('service/m27');
  expect(state.unexpected).toEqual([]);
});

test('@core 窄屏更换模型地址须输入新密钥，确认清除后立即停用并保留消息草稿', async ({
  page,
}, info) => {
  const state = await mockAdmin(page);
  await page.setViewportSize({ width: 320, height: 620 });
  await page.goto('/admin/agent');
  await page.getByRole('link', { name: /算法题助手/ }).click();
  const text = page.getByRole('textbox', { name: '消息' });
  await text.fill('待发草稿');
  const connection = page.getByRole('button', { name: /模型管理，默认模型/ });
  await page.getByRole('button', { name: '返回联系人' }).click();
  await connection.click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await dialog.getByRole('button', { name: '编辑 test-model' }).click();
  const address = dialog.getByRole('textbox', { name: /接口地址/ });
  const secret = dialog.getByLabel('API Key', { exact: true });
  const save = dialog.getByRole('button', { name: '保存连接' });
  await expect(save).toBeDisabled();
  await address.fill('http://api.example.test/v1');
  await save.click();
  await expect(dialog.getByText(/请填写公网 HTTPS 地址/)).toBeVisible();
  await address.fill(config.baseUrl!);
  await secret.fill('entered-for-the-original-provider');
  await dialog.getByRole('button', { name: '显示 API Key' }).click();
  await expect(secret).toHaveAttribute('type', 'text');
  const baseUrl = 'https://api.example.test/v1';
  await address.fill(baseUrl);
  await expect(secret).toHaveValue('');
  await expect(secret).toHaveAttribute('type', 'password');
  await save.click();
  await expect(secret).toBeFocused();
  const key = randomUUID();
  await secret.fill(key);
  await expect(dialog.getByText('请填写 API Key。')).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('connection-dark.png') });
  await save.click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText(baseUrl);
  await expect(confirm).toContainText('取消待审批操作、提醒和订阅');
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('connection-confirm.png'),
  });
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(secret).toHaveValue(key);
  expect(state.updates).toEqual([]);
  await save.click();
  await confirm.getByRole('button', { name: '确认更换' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.updates).toEqual([
    { baseUrl, apiKey: key, name: firstConnection.name, model: config.model, version: 1 },
  ]);
  await connection.click();
  await dialog.getByRole('button', { name: '编辑 test-model' }).click();
  await expect(address).toHaveValue(baseUrl);
  await expect(secret).toHaveValue('');
  await dialog.getByRole('button', { name: '清除连接' }).click();
  await confirm.getByRole('button', { name: '继续编辑' }).click();
  expect(state.cleared).toEqual([]);
  await dialog.getByRole('button', { name: '清除连接' }).click();
  await confirm.getByRole('button', { name: '确认清除' }).click();
  await page.getByRole('link', { name: /算法题助手/ }).click();
  await expect(text).toBeDisabled();
  await expect(text).toHaveValue('待发草稿');
  await page.getByRole('button', { name: '添加模型' }).click();
  await expect(secret).toHaveValue('');
  expect(state.cleared).toEqual([2]);
  expect(state.sent).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('切换服务保留各自的模型草稿，不能把默认模型误存到之前的连接', async ({ page }) => {
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: /模型管理，默认模型/ }).click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await dialog.getByRole('button', { name: '编辑 test-model' }).click();
  const address = dialog.getByRole('textbox', { name: /接口地址/ });
  const model = dialog.getByRole('textbox', { name: /模型名/ });
  const custom = dialog.getByRole('radio', { name: '自定义服务' });
  const openai = dialog.getByRole('radio', { name: 'OpenAI' });
  const save = dialog.getByRole('button', { name: '保存连接' });
  const key = dialog.getByLabel('API Key', { exact: true });
  await custom.click();
  await expect(key).toHaveJSProperty('required', true);
  await address.fill('https://localhost:8443/v1');
  await model.fill('custom-model');
  await key.fill(randomUUID());
  await save.click();
  await expect(dialog.getByText(/请填写公网 HTTPS 地址/)).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await address.fill('https://custom.example.com/v1');
  await openai.click();
  await expect(model).toHaveValue(config.model!);
  await expect(save).toBeDisabled();
  await dialog.getByRole('button', { name: '取消' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '继续编辑' }).click();
  await custom.click();
  await expect(model).toHaveValue('custom-model');
  await expect(address).toHaveValue('https://custom.example.com/v1');
  await openai.click();
  await address.fill('https://other.example.com/v1');
  await openai.click();
  await expect(model).toHaveValue(config.model!);
  await expect(save).toBeDisabled();
  expect(state.updates).toEqual([]);
});

test('清除确认框打开时同步到新绑定，说明由谁占用并阻止删除', async ({ page }) => {
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: /模型管理，默认模型/ }).click();
  await page.getByRole('button', { name: '编辑 test-model' }).click();
  await page.getByRole('button', { name: '清除连接' }).click();
  const confirm = page.getByRole('alertdialog', { name: '清除模型连接？' });
  const clear = confirm.getByRole('button', { name: '确认清除' });
  await expect(clear).toBeEnabled();
  state.bots.forEach((item) => (item.connectionId = firstConnection.id));
  await expect(clear).toBeDisabled();
  await expect(confirm.getByText(/请先为「算法题助手」改选模型/)).toBeVisible();
  await confirm.getByRole('button', { name: '继续编辑' }).click();
  await expect(page.getByRole('button', { name: '清除连接' })).toBeDisabled();
  expect(state.cleared).toEqual([]);
});

test('清除请求到达时其他窗口刚绑定模型，重读 Bot 并保留本次编辑', async ({ page }) => {
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: /模型管理，默认模型/ }).click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await dialog.getByRole('button', { name: '编辑 test-model' }).click();
  const model = dialog.getByRole('textbox', { name: /模型名/ });
  await model.fill('local-edit');
  const clear = dialog.getByRole('button', { name: '清除连接' });
  await clear.click();
  await page.route('**/api/admin/agent/connections/**', async (route) => {
    if (route.request().method() === 'DELETE')
      state.bots.forEach((item) => (item.connectionId = firstConnection.id));
    await route.fallback();
  });
  const confirm = page.getByRole('alertdialog', { name: '清除模型连接？' });
  await confirm.getByRole('button', { name: '确认清除' }).click();
  await expect(dialog.getByText(/还有 Bot 固定使用此模型/)).toBeVisible();
  await expect(clear).toBeDisabled();
  await expect(dialog.getByText(/请先为「算法题助手」改选模型/)).toBeVisible();
  await expect(model).toHaveValue('local-edit');
  await expect(dialog.getByRole('button', { name: '放弃并重载' })).toHaveCount(0);
  expect(state.cleared).toEqual([]);
  expect(state.updates).toEqual([]);
});

test('模型连接版本冲突先保留输入，放弃后加载新版本，取消不会写入', async ({ page }) => {
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  const connection = page.getByRole('button', { name: /模型管理，默认模型/ });
  await connection.click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await dialog.getByRole('button', { name: '编辑 test-model' }).click();
  const model = dialog.getByRole('textbox', { name: '模型名' });
  await model.fill('old-draft');
  const key = dialog.getByLabel('API Key', { exact: true });
  await key.fill(randomUUID());
  Object.assign(state.connection, {
    version: 2,
    model: 'saved-elsewhere',
    connections: [{ ...firstConnection, name: 'saved-elsewhere', model: 'saved-elsewhere' }],
  });
  await dialog.getByRole('button', { name: '保存连接' }).click();
  await expect(dialog.getByText(/模型连接已变化/)).toBeVisible();
  await expect(model).toHaveValue('old-draft');
  await dialog.getByRole('button', { name: '放弃并重载' }).click();
  await expect(model).toHaveValue('saved-elsewhere');
  await expect(key).toHaveValue('');
  await model.fill('draft');
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').getByRole('button', { name: '放弃修改' }).click();
  await expect(connection).toBeFocused();
  await expect(connection).toHaveAccessibleName('模型管理，默认模型 saved-elsewhere');
  await expect(page.getByRole('button', { name: '当前模型 saved-elsewhere' })).toContainText(
    'saved-elsewhere',
  );
  expect(state.updates.length).toBe(1);
  expect(state.sent).toEqual([]);
});

test('任务停用或已存密钥无法读取时提示不同原因，未启用任务仍可更新连接', async ({ page }) => {
  const state = await mockAdmin(page, {
    connection: { enabled: false, connections: [{ ...firstConnection, available: false }] },
  });
  await page.goto('/admin/agent');
  await expect(page.getByText(/无法读取已保存的 API Key/)).toBeVisible();
  state.connection.tasksEnabled = false;
  await page.reload();
  await expect(page.getByText(/任务服务未启用/)).toBeVisible();
  await page.getByRole('button', { name: /模型管理，默认模型/ }).click();
  await page.getByRole('button', { name: '编辑 test-model' }).click();
  const key = randomUUID();
  await page.getByLabel('API Key', { exact: true }).fill(key);
  await page.getByRole('button', { name: '保存连接' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '消息' })).toBeDisabled();
  expect(state.updates[0]?.apiKey).toBe(key);
  expect(state.sent).toEqual([]);
});

test('任务停用仍能查看或拒绝待审批操作，不允许批准执行', async ({ page }) => {
  const detail = openConversation(bot.id);
  proposal(detail);
  const state = await mockAdmin(page, {
    connection: { enabled: false, tasksEnabled: false },
    chats: [detail],
  });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: '核对并审批' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '批准执行' })).toBeDisabled();
  await expect(dialog.getByText(/任务服务未启用，暂时无法批准/)).toBeVisible();
  await dialog.getByRole('button', { name: '拒绝' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.decisions.map((decision) => decision.approve)).toEqual([false]);
});

test('接口地址以 /responses 结尾时可沿用密钥，输入无效模型或密钥时不提交', async ({ page }) => {
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: /模型管理，默认模型/ }).click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  await dialog.getByRole('button', { name: '编辑 test-model' }).click();
  const address = dialog.getByRole('textbox', { name: /接口地址/ });
  const key = dialog.getByLabel('API Key', { exact: true });
  const model = dialog.getByRole('textbox', { name: '模型名' });
  const save = dialog.getByRole('button', { name: '保存连接' });
  await address.fill('https://API.OPENAI.com:443/v1/responses/');
  await model.fill('with spaces');
  await save.click();
  await expect(model).toBeFocused();
  await model.fill('valid');
  await key.fill('invalid value');
  await save.click();
  await expect(key).toBeFocused();
  expect(state.updates).toEqual([]);
  await key.fill('');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(state.updates[0]?.apiKey).toBe('');
});

test('@core 各 Bot 独立显示动态、未读与审批，切换联系人打开原聊天', async ({ page }, info) => {
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
  const bots: AgentBot[] = [
    { ...bot, name: '栗子', avatar: 'FOX' },
    { ...bot, id: randomUUID(), name: '阿布', avatar: 'BOT' },
    { ...bot, id: randomUUID(), name: '布丁', avatar: 'PANDA' },
    { ...bot, id: randomUUID(), name: '墨墨', avatar: 'CAT' },
    { ...bot, id: randomUUID(), name: '小蓝', avatar: 'WHALE' },
  ];
  const chats = bots.map((b) => openConversation(b.id));
  const primary = chats[0]!;
  ongoing(primary, 'RUNNING', '帮我看一下 A + B 这道题。');
  reply(primary, '样例和题面是一致的。需要我再检查一下边界情况吗？');
  ongoing(primary, 'RUNNING', '好，帮我挑两组容易出错的输入。');
  ongoing(chats[1]!, 'RUNNING', '看看今天的提交情况');
  proposal(chats[2]!);
  ongoing(chats[3]!);
  reply(chats[3]!, '本周新增了 12 道题。');
  chats[3]!.conversation.unreadCount = 1;
  ongoing(chats[4]!);
  reply(chats[4]!, '测试数据已经整理好了。');
  const state = await mockAdmin(page, { bots, chats });
  await page.goto('/admin/agent');
  const contacts = page.getByRole('navigation', { name: '联系人列表' });
  const current = contacts.getByRole('link', { name: /栗子/ });
  const next = contacts.getByRole('link', { name: /阿布/ });
  await expect(current).toHaveAttribute('aria-current', 'page');
  await expect(current.locator('[data-working=true]')).toBeVisible();
  await expect(next.locator('[data-working=true]')).toBeVisible();
  await expect(contacts.locator('[data-needs-approval=true]')).toHaveCount(1);
  await expect(page.getByRole('log').locator('[data-working=true]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /历史对话|新对话/ })).toHaveCount(0);
  const eyes = next.locator('.agent-portrait-eyes');
  await expect.poll(() => eyes.evaluate((node) => node.getAnimations().length)).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('contacts.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => eyes.evaluate((node) => node.getAnimations().length)).toBe(0);
  await expect(next.locator('[data-working=true]')).toBeVisible();
  const search = page.getByRole('searchbox', { name: '搜索联系人' });
  await search.fill('布');
  await expect(contacts.getByRole('link')).toHaveCount(2);
  await search.press('Escape');
  await expect(contacts.getByRole('link')).toHaveCount(5);
  const other = chats[1]!;
  reply(other, '今天已经提交了 42 次。');
  other.conversation.unreadCount = 1;
  await expect(next).toContainText('今天已经提交了 42 次。');
  await expect(next.locator('[data-working=true]')).toHaveCount(0);
  await expect(next.getByLabel('1 条未读消息')).toBeVisible();
  expect(state.receipts).toEqual([]);
  await next.click();
  await expect(page.getByRole('log')).toContainText('今天已经提交了 42 次。');
  await expect.poll(() => state.receipts).toEqual([{ id: other.conversation.id, sequence: 2 }]);
  await expect(next.getByLabel('1 条未读消息')).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByRole('button', { name: '返回联系人' }).click();
  await expect(contacts).toBeVisible();
  await page.screenshot({ path: info.outputPath('roster.png') });
  await current.click();
  await expect(page.getByRole('log')).toContainText('边界情况');
  await noOverflow(page);
  expect(state.unexpected).toEqual([]);
});

test('头像取消不上传，裁剪保存后刷新可见，换回预设不影响任务', async ({ page }, info) => {
  const detail = openConversation(bot.id);
  ongoing(detail);
  const state = await mockAdmin(page, { chats: [detail] });
  const fileId = randomUUID();
  let content: Buffer | undefined;
  let uploads = 0;
  await page.route('**/api/admin/files/**', (route) => {
    const request = route.request();
    expect(request.headers()['x-expected-user-id']).toBe(owner);
    if (request.method() === 'POST') {
      expect(request.url()).toMatch(/\/files\/avatars$/);
      expect(request.headers()['x-csrf-token']).toBe(csrf);
      expect(request.headers()['content-type']).toBe('image/png');
      uploads++;
      content = request.postDataBuffer()!;
      expect(content.readUInt32BE(16)).toBe(512);
      expect(content.readUInt32BE(20)).toBe(512);
      return respond(route, { id: fileId });
    }
    expect(request.url()).toContain(fileId);
    return route.fulfill({
      headers: { ...headers, 'Content-Length': String(content!.length) },
      contentType: 'image/png',
      body: content!,
    });
  });
  await page.goto('/admin/agent');
  const settings = page.getByRole('button', { name: 'Bot 设置' });
  await settings.click();
  await page.getByRole('button', { name: '更换头像' }).click();
  const input = page.locator('input[type="file"][aria-label="上传头像"]');
  const bitmap = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 600;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createLinearGradient(0, 0, 900, 600);
    gradient.addColorStop(0, '#f692c0');
    gradient.addColorStop(1, '#5a5edf');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 900, 600);
    ctx.fillStyle = '#e6f4ff';
    ctx.beginPath();
    ctx.arc(450, 300, 180, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#292155';
    for (const x of [384, 516]) {
      ctx.beginPath();
      ctx.arc(x, 280, 20, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(450, 332, 48, 0, Math.PI);
    ctx.fill();
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  const photo = { name: 'smile.png', mimeType: 'image/png', buffer: Buffer.from(bitmap, 'base64') };
  await input.setInputFiles(photo);
  const crop = page.getByRole('dialog', { name: '裁剪头像' });
  await crop.getByRole('button', { name: '取消' }).click();
  await expect(crop).toHaveCount(0);
  await input.setInputFiles(photo);
  await crop.getByRole('slider', { name: /缩放/ }).press('PageUp');
  await crop.getByLabel('移动头像').press('ArrowRight');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('crop.png') });
  await crop.getByRole('button', { name: '确认裁剪' }).click();
  await expect(crop).toHaveCount(0);
  expect(uploads).toBe(0);
  await expect(page.getByText(/停止该 Bot/)).toHaveCount(0);
  await page.getByRole('button', { name: '保存设置' }).click();
  const contact = page.getByRole('navigation', { name: '联系人列表' }).getByRole('link');
  await expect(contact.locator('img')).toBeVisible();
  await expect(contact.locator('[data-working=true]')).toBeVisible();
  await page.reload();
  await expect
    .poll(() =>
      contact
        .locator('img')
        .evaluateAll((images) => images.map((n) => (n as HTMLImageElement).naturalWidth)),
    )
    .toEqual([512]);
  await settings.click();
  await page.getByRole('button', { name: '更换头像' }).click();
  await page.getByRole('radio', { name: '小鲸鱼' }).press('Space');
  await page.getByRole('button', { name: '保存设置' }).click();
  await expect(contact.locator('img')).toHaveCount(0);
  expect(uploads).toBe(1);
  expect(state.bots[0]?.avatarFileId).toBeNull();
  expect(state.bots[0]?.avatar).toBe('WHALE');
  await page.setViewportSize({ width: 320, height: 730 });
  await settings.click();
  await page.getByRole('button', { name: '更换头像' }).click();
  const gallery = page.getByRole('radiogroup', { name: '头像' });
  await expect(gallery.getByRole('radio')).toHaveCount(16);
  await gallery.getByRole('radio', { name: '小企鹅' }).press('Space');
  await gallery.getByRole('radio', { name: '小老虎' }).press('Space');
  await expect(gallery.getByRole('radio', { name: '小老虎' })).toBeChecked();
  const dialog = page.getByRole('dialog', { name: '编辑 Bot' });
  await expect
    .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('gallery.png') });
  expect(uploads).toBe(1);
  await page.getByRole('button', { name: '保存设置' }).click();
  await expect(dialog).toHaveCount(0);
  expect(uploads).toBe(1);
  expect(state.bots[0]?.avatarFileId).toBeNull();
  expect(state.bots[0]?.avatar).toBe('TIGER');
  await page.reload();
  const activePortrait = page
    .getByRole('heading', { name: '算法题助手' })
    .locator('../..')
    .locator('[data-working=true] .agent-portrait-eyes');
  await expect(activePortrait).toBeVisible();
  await expect
    .poll(() => activePortrait.evaluate((el) => getComputedStyle(el).animationName))
    .toBe('agent-gaze');
  await settings.click();
  await page.getByRole('button', { name: '更换头像' }).click();
  await expect(page.getByRole('radio', { name: '小老虎' })).toBeChecked();
  expect(state.unexpected).toEqual([]);
});

test('工具调用只在任务中按需展开，聊天保留待审批和产物', async ({ page }, info) => {
  const detail = openConversation(bot.id);
  const pending = proposal(detail);
  for (let i = 0; i < 10; i++) {
    detail.actions.push({
      ...pending,
      id: randomUUID(),
      tool: 'catalog_statistics',
      status: i === 0 ? 'FAILED' : 'SUCCEEDED',
      summary: '已统计题库分布',
      digest: null,
    });
  }
  await mockAdmin(page, { chats: [detail] });
  await page.goto('/admin/agent?chat=' + detail.conversation.id);
  const log = page.getByRole('log');
  await expect(log.getByRole('button', { name: '核对并审批' })).toBeVisible();
  await expect(log.getByText('A + B · C++ 参考解法')).toBeVisible();
  await expect(log.getByText(/题库分布|工具调用/)).toHaveCount(0);
  await page.getByRole('button', { name: /对话详情/ }).click();
  const toggle = page.getByRole('button', { name: /工具调用 · 10/ });
  await expect(page.getByText('1 次操作未完成')).toBeVisible();
  const result = page.getByRole('button', { name: '查看题库分布 · 已完成' });
  await expect(result).toHaveCount(0);
  await toggle.click();
  await expect(result).toHaveCount(9);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('activity.png') });
  await result.first().click();
  await expect(page.getByRole('heading', { name: '查看题库分布' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(result.first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(log.getByRole('button', { name: '核对并审批' })).toBeVisible();
});

for (const motion of ['reduce', 'no-preference'] as const) {
  test('收发按整条播放一次，重连和重载不重播 · ' + motion, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.addInitScript(() => {
      document.addEventListener('animationstart', (event) => {
        if (event.animationName === 'agent-send' || event.animationName === 'agent-receive')
          document.documentElement.dataset.arrivals =
            (document.documentElement.dataset.arrivals ?? '') + event.animationName + ',';
      });
    });
    const detail = openConversation(bot.id);
    ongoing(detail);
    reply(detail, '原有回复');
    const state = await mockAdmin(page, { chats: [detail] });
    await page.goto('/admin/agent?chat=' + detail.conversation.id);
    const input = page.getByRole('textbox', { name: '消息' });
    await expect(page.getByRole('log').getByText('原有回复')).toBeVisible();
    const effects = () => page.evaluate(() => document.documentElement.dataset.arrivals ?? '');
    await input.fill('分析题库');
    await input.press('Enter');
    await expect.poll(() => state.sent.length).toBe(1);
    if (motion === 'no-preference') await expect.poll(effects).toBe('agent-send,');
    reply(detail, '已核对题库');
    await expect(page.getByRole('log').getByText('已核对题库')).toBeInViewport();
    const calls = state.calls;
    await expect.poll(() => state.calls).toBeGreaterThan(calls);
    expect(await effects()).toBe(motion === 'reduce' ? '' : 'agent-send,agent-receive,');
    await page.reload();
    await expect(page.getByRole('log').getByText('已核对题库')).toBeVisible();
    await expect.poll(() => state.calls).toBeGreaterThan(calls + 1);
    expect(await effects()).toBe('');
  });
}

const publicTools: AgentConfig['tools'] = [
  ...config.tools,
  {
    name: 'problem_update_public',
    label: '编辑公开题面',
    group: '题目',
    approval: true,
    description: '修改公开题面',
  },
  {
    name: 'problem_revert',
    label: '撤销公开题面修改',
    group: '题目',
    approval: true,
    description: '撤销本 Bot 的修改',
  },
];

test('@core 收起联系人后保留草稿、当前对象和状态，可键盘切换，刷新记住宽度', async ({
  page,
}, info) => {
  const bots: AgentBot[] = [
    { ...bot, name: '栗子', avatar: 'FOX' },
    { ...bot, id: randomUUID(), name: '阿布', avatar: 'BOT' },
    { ...bot, id: randomUUID(), name: '布丁', avatar: 'PANDA' },
    { ...bot, id: randomUUID(), name: '墨墨', avatar: 'CAT' },
    { ...bot, id: randomUUID(), name: '小蓝', avatar: 'WHALE', enabled: false },
  ];
  const chats = bots.map((b) => openConversation(b.id));
  ongoing(chats[0]!, 'RUNNING', '帮我看看整数加法的测试点。');
  reply(chats[0]!, '有正数和零，还可以补一组负数相加、两数互为相反数的情况。');
  ongoing(chats[1]!);
  proposal(chats[2]!);
  chats[2]!.conversation.unreadCount = 3;
  ongoing(chats[3]!);
  reply(chats[3]!, '已整理完成。');
  chats[3]!.conversation.unreadCount = 1;
  const api = await mockAdmin(page, { bots, chats });
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('/admin/agent');
  const list = page.getByRole('navigation', { name: '联系人列表' });
  const input = page.getByRole('textbox', { name: '消息' });
  const draft = '补一组异号数据，保留现有顺序。';
  await input.fill(draft);
  const before = await input.evaluate((node) => node.clientWidth);
  const search = page.getByRole('searchbox', { name: '搜索联系人' });
  await search.fill('墨');
  await expect(list.getByRole('link')).toHaveCount(1);
  await page.getByRole('button', { name: '收起联系人' }).press('Enter');
  const expand = page.getByRole('button', { name: '展开联系人' });
  await expect(expand).toBeFocused();
  await expect(search).toHaveCount(0);
  await expect(list.getByRole('link')).toHaveCount(5);
  await expect(list.getByRole('link', { name: /栗子/ })).toHaveAttribute('aria-current', 'page');
  await expect(list.getByRole('link', { name: /阿布.*工作中/ })).toBeVisible();
  await expect(list.getByRole('link', { name: /布丁.*待审批.*3 条未读/ })).toBeVisible();
  await expect(list.getByRole('link', { name: /小蓝.*已停用/ })).toBeVisible();
  await expect(input).toHaveValue(draft);
  await expect.poll(() => input.evaluate((node) => node.clientWidth)).toBeGreaterThan(before + 120);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('avatar-rail.png') });
  await list.getByRole('link', { name: /墨墨/ }).hover();
  await expect(page.getByRole('tooltip').filter({ hasText: '墨墨' })).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await list.getByRole('link', { name: /墨墨/ }).press('Enter');
  await expect(input).toHaveValue('');
  await expect(list.getByRole('link', { name: /栗子.*草稿/ })).toBeVisible();
  await list.getByRole('link', { name: /栗子/ }).click();
  await expect(input).toHaveValue(draft);
  await input.clear();
  await page.reload();
  await expect(expand).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole('button', { name: '返回联系人' }).click();
  await expect(search).toBeVisible();
  await expect(expand).toHaveCount(0);
  await page.setViewportSize({ width: 1100, height: 760 });
  await expand.click();
  await expect(search).toHaveValue('');
  await expect.poll(() => input.evaluate((node) => node.clientWidth)).toBe(before);
  expect(api.sent).toEqual([]);
  await noOverflow(page);
});

test('收起和展开时多行草稿自动换行，历史长回复仍停在当前段落', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 760 });
  const chat = openConversation(bot.id);
  ongoing(chat);
  const paragraphs = Array.from(
    { length: 32 },
    (_, i) => `第 ${i + 1} 组。` + '检查输入输出顺序以及每个测试点的边界条件。'.repeat(6),
  );
  reply(chat, paragraphs.join('\n\n'));
  await mockAdmin(page, { chats: [chat] });
  await page.goto('/admin/agent');
  const input = page.getByRole('textbox', { name: '消息' });
  await input.fill('还需要测一下大整数。'.repeat(17));
  const height = await input.evaluate((node) => node.clientHeight);
  const excerpt = page.getByRole('log').getByText(paragraphs[14]!, { exact: true });
  await excerpt.evaluate((node) => node.scrollIntoView({ block: 'start' }));
  await expect(page.getByRole('button', { name: '回到最新' })).toBeVisible();
  const top = () => excerpt.evaluate((node) => node.getBoundingClientRect().top);
  const position = await top();
  for (const collapse of [true, false]) {
    await page.getByRole('button', { name: collapse ? '收起联系人' : '展开联系人' }).click();
    const list = page.getByRole('complementary', { name: 'Bot 联系人' });
    await list.evaluate(async (node) => {
      await Promise.all(node.parentElement!.getAnimations().map((a) => a.finished));
    });
    const measured = () => input.evaluate((node) => node.clientHeight);
    if (collapse) await expect.poll(measured).toBeLessThan(height);
    else await expect.poll(measured).toBe(height);
    await expect.poll(async () => Math.abs((await top()) - position)).toBeLessThan(3);
    await expect(excerpt).toBeInViewport({ ratio: 0.9 });
  }
});

test('窄屏标题始终切换当前 Bot 的模型，连接损坏时能精确打开对应的修复表单', async ({
  page,
}, info) => {
  const alternate = {
    ...firstConnection,
    id: randomUUID(),
    name: '固定服务',
    model: 'locked-model',
    available: false,
  };
  const active = { ...bot, connectionId: alternate.id };
  const chat = openConversation(active.id);
  ongoing(chat);
  const api = await mockAdmin(page, {
    bots: [active],
    chats: [chat],
    connection: { connections: [firstConnection, alternate] },
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/admin/agent?chat=' + chat.conversation.id);
  const picker = page.getByRole('button', { name: '当前模型 固定服务' });
  await expect(picker).toBeVisible();
  await expect(page.getByRole('button', { name: '停止任务' })).toBeVisible();
  const nickname = page
    .getByRole('button', { name: 'Bot 设置' })
    .getByText(bot.name, { exact: true });
  await expect
    .poll(() => nickname.evaluate((node) => node.scrollWidth - node.clientWidth))
    .toBeLessThanOrEqual(1);
  await noOverflow(page);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('mobile-chat-model.png') });
  await picker.click();
  await expect(page.getByRole('dialog', { name: /为 算法题助手 选择模型/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '修复连接' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', { name: /模型名/ })).toHaveValue(alternate.model);
  await dialog.getByRole('button', { name: '返回模型列表' }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: '固定服务' })).toContainText(
    '固定使用',
  );
  await expect(
    dialog.getByRole('listitem').filter({ hasText: firstConnection.name }),
  ).toContainText('全局默认');
  await noOverflow(page);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('mobile-models.png') });
  expect(api.updates).toEqual([]);
});

test('从标题栏给单个 Bot 切换模型，保留聊天草稿和全局默认模型', async ({ page }, info) => {
  const alternate = {
    ...firstConnection,
    id: randomUUID(),
    name: '题库专用',
    model: 'code-large',
    baseUrl: 'https://provider.example.test/v1',
  };
  const state = await mockAdmin(page, {
    connection: { connections: [firstConnection, alternate] },
  });
  await page.goto('/admin/agent');
  const draft = page.getByRole('textbox', { name: '消息' });
  await draft.fill('补充一个样例');
  await page.getByRole('button', { name: '当前模型 test-model' }).click();
  const dialog = page.getByRole('dialog', { name: /为 算法题助手 选择模型/ });
  await dialog.getByRole('button', { name: /使用模型/ }).click();
  await page.getByRole('option', { name: /题库专用/ }).click();
  await expect(dialog.getByText(/后续消息和相关上下文/)).toContainText(alternate.baseUrl);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('switch-model.png') });
  await dialog.getByRole('button', { name: '核对影响' }).click();
  await page.getByRole('button', { name: /停止并保存|确认保存/ }).click();
  await expect(page.getByRole('button', { name: '当前模型 题库专用' })).toBeVisible();
  await expect(draft).toHaveValue('补充一个样例');
  expect(state.bots[0]?.connectionId).toBe(alternate.id);
  expect(state.connection.defaultConnectionId).toBe(firstConnection.id);
  expect(state.sent).toEqual([]);
  await page.reload();
  await expect(page.getByRole('button', { name: '当前模型 题库专用' })).toBeVisible();
  state.connection.connections[1]!.available = false;
  await page.reload();
  await expect(draft).toBeDisabled();
  await expect(page.getByText(/无法读取已保存的 API Key/)).toBeVisible();
});

test('选中后其他窗口更换了地址，复核新地址后才能绑定 Bot', async ({ page }) => {
  const alternate = {
    ...firstConnection,
    id: randomUUID(),
    name: '题库专用',
    baseUrl: 'https://provider.example.test/v1',
  };
  const state = await mockAdmin(page, {
    connection: { connections: [firstConnection, alternate] },
  });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: '当前模型 test-model' }).click();
  const dialog = page.getByRole('dialog', { name: /为 算法题助手 选择模型/ });
  await dialog.getByRole('button', { name: /使用模型/ }).click();
  await page.getByRole('option', { name: /题库专用/ }).click();
  await expect(dialog.getByText(/后续消息和相关上下文/)).toContainText(alternate.baseUrl);
  state.connection.connections[1]!.baseUrl = 'https://changed.example.test/v1';
  const save = dialog.getByRole('button', { name: '核对影响' });
  await save.click();
  await page.getByRole('button', { name: /停止并保存|确认保存/ }).click();
  await expect(dialog.getByText(/模型连接已变化/)).toBeVisible();
  await expect(dialog.getByText(/后续消息和相关上下文/)).toContainText('changed.example.test');
  expect(state.bots[0]?.connectionId).toBeNull();
  await save.click();
  await page.getByRole('button', { name: /停止并保存|确认保存/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.bots[0]?.connectionId).toBe(alternate.id);
});

test('自主模式需明确开放公开题写入，编辑器切换与保存保留权限', async ({ page }, info) => {
  const state = await mockAdmin(page, { connection: { tools: publicTools } });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  const dialog = page.getByRole('dialog', { name: '编辑 Bot' });
  await expect(dialog.getByRole('radio', { name: '协作' })).toBeChecked();
  const allow = dialog.getByRole('switch', { name: /允许编辑和撤销公开题面/ });
  await dialog.getByRole('radio', { name: '顾问' }).click();
  await expect(allow).toHaveCount(0);
  await dialog.getByRole('radio', { name: '自主' }).click();
  await expect(allow).not.toBeChecked();
  await allow.press('Space');
  await expect(dialog.getByText(/公开题面修改会直接生效/)).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: info.outputPath('autonomy.png') });
  await dialog.getByRole('button', { name: '核对影响' }).click();
  await page.getByRole('button', { name: /停止并保存|确认保存/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.bots[0]).toMatchObject({ autonomy: 'AUTONOMOUS', scope: 'ALL' });
  expect(state.bots[0]?.tools).toEqual(
    expect.arrayContaining(['problem_update_public', 'problem_revert']),
  );
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  await expect(allow).toBeChecked();
  await allow.press('Space');
  await dialog.getByRole('button', { name: '核对影响' }).click();
  await page.getByRole('button', { name: /停止并保存|确认保存/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.bots[0]?.scope).toBe('PRIVATE');
  expect(state.bots[0]?.tools).not.toContain('problem_update_public');
});

for (const conflict of [true, false]) {
  test(
    conflict ? '题面版本已变时撤销不覆盖新内容' : '在操作记录确认撤销公开题面',
    async ({ page }, info) => {
      const detail = openConversation(bot.id);
      const edit = proposal(detail);
      Object.assign(edit, {
        status: 'SUCCEEDED',
        digest: null,
        tool: 'problem_update_public',
        summary: '已修改公开题面',
        problemId: randomUUID(),
      });
      detail.conversation.needsApproval = false;
      detail.conversation.active = false;
      detail.runs[0]!.status = 'COMPLETED';
      await mockAdmin(page, {
        chats: [detail],
        bots: [
          { ...bot, tools: publicTools.map((t) => t.name), scope: 'ALL', autonomy: 'AUTONOMOUS' },
        ],
        connection: { tools: publicTools },
      });
      let reverted = false;
      const url = '**/actions/' + edit.id;
      await page.route(url, (route) =>
        respond(route, {
          action: edit,
          arguments: JSON.stringify({ draft: JSON.stringify({ title: '新标题' }) }),
          baseline: null,
          result: null,
          edit: { fields: ['title'], version: 3, reverted },
        }),
      );
      const calls: unknown[] = [];
      await page.route(url + '/revert', (route) => {
        const request = route.request();
        expect(request.method()).toBe('POST');
        expect(request.headers()['x-expected-user-id']).toBe(owner);
        expect(request.headers()['x-csrf-token']).toBe(csrf);
        calls.push(request.postDataJSON());
        if (conflict) return problem(route, 409);
        reverted = true;
        return route.fulfill({ status: 204, headers });
      });
      await page.goto('/admin/agent');
      await page.getByRole('button', { name: /对话详情/ }).click();
      await page.getByRole('button', { name: /工具调用 · 1/ }).click();
      await page.getByRole('button', { name: '编辑公开题面 · 已完成' }).click();
      await expect(page.getByText('自动执行')).toBeVisible();
      await expect(page.getByText('变更了题名')).toBeVisible();
      const undo = page.getByRole('button', { name: '撤销修改' });
      await undo.click();
      await page.getByRole('alertdialog').getByRole('button', { name: '取消' }).click();
      expect(calls).toEqual([]);
      await page.screenshot({ animations: 'disabled', path: info.outputPath('undo.png') });
      await undo.click();
      await page.getByRole('button', { name: '确认撤销' }).click();
      if (conflict) {
        await expect(page.getByText(/未覆盖后续修改/)).toBeVisible();
        await expect(undo).toBeDisabled();
      } else {
        await expect(page.getByText('已撤销', { exact: true })).toBeVisible();
        await expect(undo).toHaveCount(0);
      }
      expect(calls).toEqual([{ version: 3 }]);
    },
  );
}

const sizes = [
  { width: 1366, height: 850 },
  { width: 320, height: 700 },
];
async function evidence(page: Page, batch: string) {
  await noOverflow(page);
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath(batch + '-' + page.viewportSize()?.width + '.jpg'),
    quality: 88,
  });
}
for (const size of sizes) {
  test('体验01 轮次结束与修改失败分开显示 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const d = openConversation(bot.id);
    const action = proposal(d);
    d.conversation.needsApproval = false;
    action.tool = 'problem_update';
    action.status = 'FAILED';
    action.summary = '只能操作在用的私有题。';
    action.digest = null;
    d.actions.push({ ...action, id: randomUUID() });
    reply(d, '已完成查询，修改未能写入。');
    await mockAdmin(page, {
      chats: [d],
      connection: {
        tools: [
          ...config.tools,
          { ...config.tools[1]!, name: 'problem_update', label: '修改私有题' },
        ],
      },
    });
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    await page.getByRole('button', { name: /对话详情，最近一轮有 2 次操作未完成/ }).click();
    const row = page.getByRole('article').filter({ hasText: '本轮已结束' });
    await expect(row).toContainText('2 次修改未完成');
    await evidence(page, '01-outcome');
  });
}

for (const size of sizes) {
  test('体验02 风险保存和取消 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const d = openConversation(bot.id);
    proposal(d);
    d.triggers.push({
      id: randomUUID(),
      kind: 'NODE_REGISTERED',
      lastFiredAt: null,
      dueAt: null,
      createdAt: now,
      instruction: '检查节点',
    });
    const api = await mockAdmin(page, { chats: [d] });
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    await page.getByRole('button', { name: 'Bot 设置' }).click();
    const dialog = page.getByRole('dialog');
    const field = dialog.getByRole('textbox', { name: '工作指令' });
    await field.fill('只检查样例');
    await dialog.getByRole('textbox', { name: '名称' }).press('Enter');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('1 个未完成任务（含 1 项待审批）');
    await expect(confirm).toContainText('1 个订阅');
    await evidence(page, '02-impact');
    await confirm.getByRole('button', { name: '返回编辑' }).click();
    await expect(field).toHaveValue('只检查样例');
    await page.keyboard.press('Escape');
    await confirm.getByRole('button', { name: '放弃编辑' }).click();
    await expect(dialog).toHaveCount(0);
    expect(api.bots[0]?.instructions).toBe(bot.instructions);
  });
  test('体验02 通知失联保留停止入口，无回执不报成功 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const d = openConversation(bot.id);
    ongoing(d);
    await mockAdmin(page, { chats: [d] });
    await page.route('**/agent/events', (r) => r.abort());
    await page.route('**/runs/*/stop', (r) => r.abort());
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    await page.getByRole('button', { name: '查看上次的任务' }).click();
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: /停止 ·/ }).click();
    await expect(drawer).toContainText('停止结果尚未确认');
    await expect(drawer).not.toContainText('已停止');
    await evidence(page, '02-recovery');
    await page.unroute('**/runs/*/stop');
    await drawer.getByRole('button', { name: '重新同步' }).click();
    await drawer.getByRole('button', { name: /停止 ·/ }).click();
    await expect(drawer).toContainText('已停止');
  });
}

for (const size of sizes) {
  test('体验03 创建只需名称，示例不代发 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const api = await mockAdmin(page, { bots: [], chats: [] });
    await page.goto('/admin/agent');
    await page.getByRole('button', { name: '创建 Bot' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('radiogroup', { name: '头像' })).not.toBeVisible();
    await dialog.getByRole('textbox', { name: '名称' }).fill('题库小助手');
    await evidence(page, '03-create');
    await dialog.getByRole('button', { name: '创建并对话' }).click();
    const example = page.getByRole('button', { name: '查看题库难度分布' });
    await example.click();
    const message = page.getByRole('textbox', { name: '消息' });
    await expect(message).toBeFocused();
    await expect(message).toHaveValue('查看题库难度分布');
    expect(api.sent).toHaveLength(0);
    await expect(example).toHaveCount(0);
    await page.reload();
    await expect(example).toBeVisible();
    api.bots[0]!.tools = [];
    await page.reload();
    await expect(message).toBeEnabled();
    await expect(example).toHaveCount(0);
  });
}
test('体验03 离开前检查未发内容，取消后原文仍在', async ({ page }) => {
  await mockAdmin(page);
  await page.goto('/admin');
  const nav = page.getByRole('navigation', { name: '管理主导航' });
  await nav.getByRole('link', { name: 'AI 助手' }).click();
  const input = page.getByRole('textbox', { name: '消息' });
  await input.fill('保留我');
  const link = nav.getByRole('link', { name: '题目', exact: true });
  await link.click({ timeout: 3000 });
  const guard = page.getByRole('alertdialog');
  await expect(guard).toContainText('算法题助手');
  await guard.getByRole('button', { name: '留下检查' }).click();
  await expect(input).toHaveValue('保留我');
  await link.click();
  await guard.getByRole('button', { name: '放弃并离开' }).click();
  await expect(page).toHaveURL(/\/admin\/problems/);
});
for (const size of sizes) {
  test('体验04 失败直接打开，同秒记录可区分 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const d = openConversation(bot.id);
    const a = proposal(d);
    d.conversation.needsApproval = false;
    a.status = 'FAILED';
    a.summary = '题目标识已占用。';
    d.actions.push(
      { ...a, id: randomUUID() },
      {
        ...a,
        id: randomUUID(),
        tool: 'catalog_statistics',
        status: 'SUCCEEDED',
        digest: null,
        problemId: randomUUID(),
        summary: '已统计题库分布',
      },
    );
    reply(d, '查询成功，创建时发现题目标识冲突。');
    await mockAdmin(page, { chats: [d] });
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    await page.getByRole('button', { name: /对话详情/ }).click();
    const row = page.getByRole('button', { name: /创建私有题 · 未完成 · 记录 2/ });
    await expect(row).toBeVisible();
    await expect(page.getByText(/次模型调用/)).not.toBeVisible();
    await expect(page.getByRole('button', { name: /查看题库分布 · 已完成/ })).toHaveCount(0);
    await evidence(page, '04-records');
    await row.click();
    await expect(page.getByText('题目标识已占用。')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row).toBeFocused();
    await page.getByRole('button', { name: /工具调用 · 3/ }).click();
    await expect(page.getByText(/次模型调用/)).toBeVisible();
    await expect(page.getByRole('button', { name: /查看题库分布 · 已完成/ })).toBeVisible();
  });
}

for (const size of sizes) {
  test('体验05 同名产物、长文、替换与失败恢复 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const d = openConversation(bot.id);
    const runId = ongoing(d, 'RUNNING', '核对入门题的样例');
    reply(d, '已生成报告。');
    const old = {
      id: randomUUID(),
      title: '题面质量检查报告',
      runId,
      createdAt: '2026-12-20T02:00:00Z',
    };
    const recent = { ...old, id: randomUUID(), createdAt: now };
    d.artifacts.push(recent, old);
    const api = await mockAdmin(page, { chats: [d] });
    api.contents.set(old.id, '😀'.repeat(12001));
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    const input = page.getByRole('textbox', { name: '消息' });
    await input.fill('只看末尾约束，先给建议');
    const files = page.getByRole('button', { name: '附加产物' });
    await files.click();
    await page
      .getByRole('button', { name: /^附加 题面.*20/ })
      .last()
      .click();
    await expect(input).toBeFocused();
    await expect(page.getByText(/未授权续读/)).toBeVisible();
    await evidence(page, '05-reference');
    await files.click();
    await page
      .getByRole('button', { name: /^附加 题面/ })
      .first()
      .click();
    const guard = page.getByRole('alertdialog');
    await guard.getByRole('button', { name: '取消' }).click();
    await page
      .getByRole('button', { name: /^附加 题面/ })
      .first()
      .click();
    const path = '**/artifacts/' + recent.id;
    await page.route(path, (r) => problem(r, 404));
    await guard.getByRole('button', { name: '替换附件' }).click();
    await expect(input).toHaveValue('只看末尾约束，先给建议');
    await expect(page.getByRole('button', { name: '发送消息' })).toBeDisabled();
    await page.unroute(path);
    await page.getByRole('button', { name: '重新读取' }).click();
    await expect(page.getByRole('button', { name: '发送消息' })).toBeEnabled();
    await expect(page.getByText(/未授权续读/)).toHaveCount(0);
    await page.getByRole('button', { name: '移除附件' }).click();
    await expect(input).toBeFocused();
    expect(api.sent).toHaveLength(0);
  });
}

for (const size of sizes) {
  test('体验06 联系人状态与只读身份，搜索无结果后恢复 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const first = { ...bot, name: '题库顾问', autonomy: 'ADVISOR' as const };
    const second = { ...bot, id: randomUUID(), name: '出题助手', avatar: 'FOX' as const };
    const third = { ...bot, id: randomUUID(), name: '巡检助手', avatar: 'BOOK' as const };
    const a = openConversation(first.id, '**样例** 已核对');
    const b = openConversation(second.id);
    proposal(b);
    b.conversation.unreadCount = 2;
    const c = openConversation(third.id);
    ongoing(c);
    await mockAdmin(page, { bots: [first, second, third], chats: [a, b, c] });
    await page.goto('/admin/agent');
    const list = page.getByRole('navigation', { name: '联系人列表' });
    await expect(list.getByText('样例 已核对')).toBeVisible();
    await expect(list.getByText('待审批')).toBeVisible();
    await expect(list.getByText('工作中')).toBeVisible();
    await expect(list.getByLabel('2 条未读消息')).toBeVisible();
    await evidence(page, '06-contacts');
    const field = page.getByRole('searchbox', { name: '搜索联系人' });
    await field.fill('没有此人');
    await expect(list).toContainText('没有找到联系人');
    await field.press('Escape');
    await list.getByRole('link', { name: /题库顾问/ }).click();
    await expect(page.getByText('顾问 · 只读')).toBeVisible();
    await noOverflow(page);
  });
}

for (const size of sizes) {
  test('体验07 触发与执行分开，只跳到消息明确关联的任务 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const d = openConversation(bot.id);
    const runId = startRun(d, '核对节点语言', 'RUNNING');
    d.messages.push(
      {
        id: randomUUID(),
        sequence: 1,
        role: 'SYSTEM',
        text: '节点注册 · 核对节点语言',
        runId,
        createdAt: now,
        artifactId: null,
        clientMessageId: null,
      },
      {
        id: randomUUID(),
        sequence: 2,
        role: 'SYSTEM',
        text: '模型或授权已变化，未执行主动任务。',
        runId: null,
        createdAt: now,
        artifactId: null,
        clientMessageId: null,
      },
    );
    startRun(d, '另一项任务', 'WAITING');
    d.triggers.push({
      id: randomUUID(),
      kind: 'NODE_REGISTERED',
      lastFiredAt: now,
      dueAt: null,
      createdAt: now,
      instruction: '核对节点语言',
    });
    await mockAdmin(page, { chats: [d] });
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    const linked = page.getByRole('button', { name: '查看关联任务' });
    await expect(linked).toHaveCount(1);
    await linked.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('核对节点语言');
    await expect(dialog).not.toContainText('另一项任务');
    await dialog.getByRole('button', { name: '查看全部任务' }).click();
    await expect(dialog).toContainText('另一项任务');
    await dialog.getByRole('tab', { name: '提醒' }).click();
    await expect(dialog).toContainText('触发不代表已执行');
    await expect(dialog.getByRole('button', { name: '设置提醒' })).toBeInViewport({ ratio: 1 });
    await dialog.getByRole('button', { name: '取消订阅' }).click();
    await expect(dialog).toContainText('已开始的任务需单独停止');
    await dialog.getByRole('button', { name: '确认取消订阅' }).scrollIntoViewIfNeeded();
    await evidence(page, '07-reminder');
    await dialog.getByRole('button', { name: '确认取消订阅' }).click();
    await expect(dialog).toContainText('暂无提醒或订阅');
    expect(d.runs.every((run) => run.status !== 'CANCELLED')).toBe(true);
  });
}

for (const size of [...sizes, { width: 390, height: 844 }]) {
  test('体验08 表格局部滚动、键盘退出和服务停用 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    if (size.width !== 390)
      await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const d = openConversation(bot.id);
    ongoing(d, 'RUNNING', '核对各题的评测模式和语言');
    reply(
      d,
      [
        '两道题的评测配置如下。',
        '',
        '| 题目标识 | 模式 | 语言 | 时间限制 | 内存限制 |',
        '| --- | --- | --- | --- | --- |',
        '| qa7-c774-sum | CORE | PyPy | 1 秒 | 128 MiB |',
        '| shortest-path | ACM | C++20 | 2 秒 | 256 MiB |',
        '',
        '整数求和使用核心代码模式，最短路径需要自行处理输入和输出。',
      ].join('\n'),
    );
    const api = await mockAdmin(page, { chats: [d] });
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    const table = page.getByRole('region', { name: /回复表格/ });
    const identifier = table.getByRole('cell', { name: 'CORE' });
    await expect(identifier).toBeVisible();
    expect(
      await identifier.evaluate((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return range.getClientRects().length;
      }),
    ).toBe(1);
    const slug = table.getByRole('cell', { name: 'qa7-c774-sum' });
    expect(await slug.evaluate((cell) => getComputedStyle(cell).whiteSpace)).toBe('nowrap');
    await table.focus();
    await evidence(page, '08-table');
    if (size.width < 400) {
      await table.press('ArrowRight');
      await expect.poll(() => table.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    }
    await table.press('Tab');
    await expect(table).not.toBeFocused();
    if (size.width === 1366) {
      await page.evaluate(() => {
        document.documentElement.style.zoom = '200%';
      });
      await expect(identifier).toBeVisible();
      await noOverflow(page);
    }
    api.connection.tasksEnabled = false;
    api.connection.enabled = false;
    await page.reload();
    await expect(page.getByText('任务服务未启用，暂时无法发送消息。')).toBeVisible();
    await expect(page.getByRole('button', { name: '发送消息' })).toBeDisabled();
    await expect(identifier).toBeVisible();
    await noOverflow(page);
  });
}
for (const size of sizes) {
  test('体验08 修订要求追加到草稿，保留附件，不代发 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const d = openConversation(bot.id);
    const a = proposal(d);
    const problemId = randomUUID();
    a.tool = 'problem_update';
    a.status = 'FAILED';
    a.digest = null;
    a.summary = '仅可修改在用的私有题。';
    d.conversation.needsApproval = false;
    d.artifacts.push({
      id: randomUUID(),
      title: '课堂练习题目修订检查清单及勘误记录',
      createdAt: now,
      runId: a.runId,
    });
    reply(d, '修改未能写入。');
    const api = await mockAdmin(page, { chats: [d] });
    await page.route('**/actions/' + a.id, (route) =>
      respond(route, {
        action: a,
        result: null,
        baseline: null,
        arguments: JSON.stringify({ problemId }),
      }),
    );
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    const input = page.getByRole('textbox', { name: '消息' });
    await input.fill('请保留题号。');
    await page.getByRole('button', { name: '附加产物' }).click();
    await page.getByRole('button', { name: /附加 课堂练习/ }).click();
    await page.getByRole('button', { name: /对话详情/ }).click();
    await page.getByRole('button', { name: /未完成 · 记录 1/ }).click();
    await page.getByRole('button', { name: '填入修订要求' }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(
      '请保留题号。\n请为题目 ' + problemId + ' 提供修订建议，先不要写入。',
    );
    await expect(page.getByRole('button', { name: /已附加 课堂练习/ })).toBeVisible();
    expect(api.sent).toHaveLength(0);
    await evidence(page, '08-revision');
  });
}

for (const size of sizes) {
  test('体验08 审批回执丢失先重读，中途不重复写入 ' + size.width, async ({ page }) => {
    await page.setViewportSize(size);
    const d = openConversation(bot.id);
    const a = proposal(d);
    const api = await mockAdmin(page, { chats: [d] });
    const decisionPath = '**/actions/' + a.id + '/decision';
    let calls = 0;
    await page.route(decisionPath, (r) => {
      calls++;
      return r.abort();
    });
    await page.goto('/admin/agent?chat=' + d.conversation.id);
    await page.getByRole('button', { name: '核对并审批' }).click();
    const approve = page.getByRole('button', { name: '批准执行' });
    await approve.click();
    const check = page.getByRole('button', { name: '核对最新记录' });
    await expect(check).toBeVisible();
    await expect(approve).toBeDisabled();
    await expect(page.getByRole('button', { name: '拒绝' })).toBeDisabled();
    await check.click();
    await expect(approve).toBeEnabled();
    await page.getByRole('button', { name: '稍后' }).click();
    expect(calls).toBe(1);
    expect(api.decisions).toHaveLength(0);
  });
}

const testDataTools: AgentConfig['tools'] = [
  ...config.tools,
  {
    name: 'testdata_list',
    label: '查看私有题测试点',
    group: '测试数据',
    description: '列出测试点名称。',
    approval: false,
  },
  {
    name: 'testdata_edit',
    label: '编写私有题测试点',
    group: '测试数据',
    description: '使用 baseDigest 签名。',
    approval: true,
  },
  {
    name: 'testdata_generate',
    label: '用程序生成测试数据',
    group: '测试数据',
    description: '使用 generatorSource 和 referenceSource。',
    approval: true,
  },
  {
    name: 'testdata_apply',
    label: '应用候选数据',
    group: '测试数据',
    description: '从构建任务应用。',
    approval: true,
  },
];

test('测试点授权由管理员明确勾选，顾问只读，自主模式可以直接保存，候选仍需审批', async ({
  page,
}, info) => {
  const state = await mockAdmin(page, {
    bots: [],
    chats: [],
    connection: { tools: testDataTools },
  });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: '创建 Bot' }).click();
  const editor = page.getByRole('dialog', { name: '创建 Bot' });
  await editor.getByRole('textbox', { name: '名称' }).fill('数据助手');
  await editor.getByRole('button', { name: /测试数据/ }).click();
  const list = editor.getByRole('checkbox', { name: /查看私有题测试点/ });
  const edit = editor.getByRole('checkbox', { name: /编写私有题测试点/ });
  const generate = editor.getByRole('checkbox', { name: /用程序生成测试数据/ });
  await expect(generate).not.toBeChecked();
  await expect(generate).toHaveAccessibleName(/需审批.*当前环境不能运行/);
  await expect(editor).not.toContainText('generatorSource');
  await expect(list).not.toBeChecked();
  await expect(edit).not.toBeChecked();
  await expect(edit).toHaveAccessibleName(/需审批/);
  await editor.getByRole('radio', { name: '顾问' }).click();
  await expect(edit).toHaveCount(0);
  await expect(generate).toHaveCount(0);
  await list.press('Space');
  await editor.getByRole('radio', { name: '自主' }).click();
  await expect(edit).not.toHaveAccessibleName(/需审批/);
  await expect(generate).not.toHaveAccessibleName(/需审批/);
  await expect(editor.getByRole('checkbox', { name: /应用候选数据/ })).toHaveAccessibleName(
    /需审批/,
  );
  await edit.press('Space');
  await expect(editor.getByText(/包括删除和整套替换/)).toBeVisible();
  await expect(editor.getByText(/无需标程/)).toBeVisible();
  await expect(editor).not.toContainText('baseDigest');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('direct-settings.png') });
  await editor.getByRole('radio', { name: '顾问' }).click();
  await expect(edit).toHaveCount(0);
  await expect(editor).not.toContainText('直接保存');
  await expect(editor).not.toContainText('直接填写');
  await editor.getByRole('radio', { name: '自主' }).click();
  await expect(edit).toBeChecked();
  await editor.getByRole('button', { name: '创建并对话' }).click();
  await expect(editor).toHaveCount(0);
  expect(state.bots[0]?.tools).toEqual(['catalog_statistics', 'testdata_list', 'testdata_edit']);
});

test('程序生成独立授权，不自动开放候选应用或其他构建工具', async ({ page }) => {
  const state = await mockAdmin(page, {
    bots: [],
    chats: [],
    connection: { tools: testDataTools, sandboxEnabled: true },
  });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: '创建 Bot' }).click();
  const editor = page.getByRole('dialog', { name: '创建 Bot' });
  await editor.getByRole('textbox', { name: '名称' }).fill('程序助手');
  await editor.getByRole('button', { name: /测试数据/ }).click();
  const generate = editor.getByRole('checkbox', { name: /用程序生成测试数据/ });
  await expect(generate).not.toBeChecked();
  await expect(generate).toHaveAccessibleName(/需审批.*应用需另行审批/);
  await generate.press('Space');
  await editor.getByRole('radio', { name: '自主' }).click();
  await expect(generate).toBeChecked();
  await expect(generate).not.toHaveAccessibleName(/需审批/);
  await expect(editor.getByRole('checkbox', { name: /应用候选数据/ })).not.toBeChecked();
  await editor.getByRole('button', { name: '创建并对话' }).click();
  await expect(editor).toHaveCount(0);
  expect(state.bots[0]?.tools).toEqual(['catalog_statistics', 'testdata_generate']);
});

for (const scenario of ['协作审批', '自主历史', '基线冲突', '未启用沙箱'] as const) {
  test(`程序生成测试数据 · ${scenario}`, async ({ page }, info) => {
    const detail = openConversation(bot.id);
    const action = proposal(detail);
    const problemId = randomUUID();
    const auto = scenario === '自主历史';
    const narrow = scenario === '协作审批';
    Object.assign(action, { tool: 'testdata_generate', summary: '用程序生成测试数据', problemId });
    if (auto) {
      detail.conversation.needsApproval = false;
      reply(detail, '已生成 2 组候选。');
      Object.assign(action, {
        status: 'SUCCEEDED',
        summary: '测试数据已生成，未独立验题',
        digest: null,
        jobId: randomUUID(),
      });
    }
    const state = await mockAdmin(page, {
      bots: [
        {
          ...bot,
          tools: ['testdata_generate', 'artifact_create'],
          autonomy: auto ? 'AUTONOMOUS' : 'COPILOT',
        },
      ],
      chats: [detail],
      connection: {
        tools: [
          ...testDataTools,
          {
            name: 'artifact_create',
            label: '保存对话产物',
            group: '产物',
            description: '保存草稿。',
            approval: false,
          },
        ],
        sandboxEnabled: scenario !== '未启用沙箱',
      },
    });
    const plan: AgentTestDataGenerateArguments = {
      problemId,
      languageId: 'cpp',
      generatorSource: `#include <iostream>

int main() {
    int n = 1;
    std::cin >> n;
    std::cout << n << ' ' << -n << '\\n';
}
`,
      referenceSource: `#include <iostream>

int main() {
    int a, b;
    std::cin >> a >> b;
    std::cout << a + b << '\\n';
}
`,
      limits: { cpuNs: 1_000_000_000, clockNs: 3_000_000_000, memoryBytes: 268_435_456 },
      cases: [
        { name: '02-edge', generatorInput: ' 42\r\n' },
        { name: '01', generatorInput: '' },
      ],
    };
    await page.route('**/actions/' + action.id, (route) =>
      respond(route, {
        action,
        arguments: JSON.stringify(plan),
        baseline: JSON.stringify({
          problemId: scenario === '基线冲突' ? randomUUID() : problemId,
          rowVersion: 7,
          testDataDigest: null,
          buildDigest: 'b'.repeat(64),
        }),
        result: auto ? 'status=SUCCEEDED stage=COMPLETE testcaseCount=2' : null,
      }),
    );
    if (narrow) await page.setViewportSize({ width: 320, height: 620 });
    if (auto)
      await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
    await page.goto('/admin/agent');
    if (narrow) await page.getByRole('link', { name: /算法题助手/ }).click();
    if (auto) {
      await page.getByRole('button', { name: /对话详情/ }).click();
      await page.getByRole('button', { name: /用程序生成测试数据 · 已完成/ }).click();
    } else await page.getByRole('button', { name: '核对并审批' }).click();
    const dialog = page.getByRole('dialog', { name: '用程序生成测试数据' });
    const approve = dialog.getByRole('button', { name: '批准生成' });
    if (scenario === '基线冲突' || scenario === '未启用沙箱') {
      if (scenario === '基线冲突') {
        await expect(dialog).toContainText('无法核对生成方案');
        await expect(dialog).not.toContainText('std::cin');
      } else await expect(dialog).toContainText('可让助手先保存程序草稿');
      await expect(approve).toBeDisabled();
      await dialog.getByRole('button', { name: '拒绝' }).click();
      await expect(dialog).toHaveCount(0);
      expect(state.decisions).toEqual([{ approve: false, digest: action.digest }]);
      return;
    }
    await expect(dialog).toContainText('CPU 1000 ms · 墙钟 3000 ms · 内存 256 MiB');
    await expect(dialog.getByLabel('C++ 生成器源码')).toHaveJSProperty(
      'textContent',
      plan.generatorSource,
    );
    await expect(dialog.getByRole('link', { name: '打开题目工作台' })).toHaveAttribute(
      'href',
      '/admin/problems/' + problemId + (auto ? '?panel=authoring' : '?panel=test-data'),
    );
    await page.screenshot({ animations: 'disabled', path: info.outputPath('generator.png') });
    await dialog.getByRole('tab', { name: '生成器' }).press('ArrowRight');
    await expect(dialog.getByLabel('cpp 标程源码')).toHaveJSProperty(
      'textContent',
      plan.referenceSource,
    );
    await dialog.getByRole('tab', { name: '标程' }).press('ArrowRight');
    await expect(dialog.getByLabel('02-edge 参数')).toHaveJSProperty('textContent', ' 42\r\n');
    await expect(dialog.getByLabel('01 参数')).toHaveText('空参数');
    await noOverflow(page);
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(dialog).toContainText('未独立验题');
    if (auto) {
      await expect(dialog).toContainText('自动执行');
      await expect(approve).toHaveCount(0);
      expect(state.decisions).toEqual([]);
    } else {
      await expect(dialog).toContainText('写入私有题需另行审批');
      await page.setViewportSize({ width: 1366, height: 900 });
      await expect(dialog.getByRole('tab', { name: /参数/, selected: true })).toBeVisible();
      await page.screenshot({ animations: 'disabled', path: info.outputPath('parameters.png') });
      await dialog.getByRole('tab', { name: '生成器' }).click();
      await expect(dialog.getByLabel('C++ 生成器源码')).toBeVisible();
      await page.screenshot({
        animations: 'disabled',
        path: info.outputPath('generator-desktop.png'),
      });
      await approve.click();
      await expect(dialog).toHaveCount(0);
      expect(state.decisions).toEqual([{ approve: true, digest: action.digest }]);
    }
  });
}

for (const replace of [false, true]) {
  test(
    replace
      ? '窄屏整套替换测试点冲突时保留拒绝，禁止再次批准'
      : '@core 逐点核对手写测试点，区分保留与空文件，批准只发摘要',
    async ({ page }, info) => {
      const detail = openConversation(bot.id);
      const action = proposal(detail);
      const problemId = randomUUID();
      Object.assign(action, { tool: 'testdata_edit', summary: '编写私有题测试点', problemId });
      const state = await mockAdmin(page, {
        chats: [detail],
        connection: { tools: testDataTools },
      });
      const add = { op: 'ADD', name: 'edge', input: '-2 42\n', output: '40\n' };
      const changes = replace
        ? [add]
        : [
            add,
            { op: 'UPDATE', name: 'zero', input: null, output: '' },
            { op: 'DELETE', name: 'old', input: null, output: null },
          ];
      await page.route('**/actions/' + action.id, (route) =>
        respond(route, {
          action,
          result: null,
          baseline: JSON.stringify({
            rowVersion: 7,
            currentCount: 3,
            testcaseCount: replace ? 1 : 3,
          }),
          arguments: JSON.stringify({
            problemId,
            baseDigest: 'c'.repeat(64),
            mode: replace ? 'REPLACE' : 'PATCH',
            changes,
          }),
        }),
      );
      if (replace) await page.setViewportSize({ width: 320, height: 620 });
      else await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
      const reads: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/admin/problems/' + problemId)) reads.push(request.url());
      });
      await page.goto('/admin/agent');
      if (replace) await page.getByRole('link', { name: /算法题助手/ }).click();
      await page.getByRole('button', { name: '核对并审批' }).click();
      const dialog = page.getByRole('dialog', { name: '编写私有题测试点' });
      await expect(dialog.getByText(/未独立验题/)).toBeVisible();
      await expect(dialog).toContainText('数据变更后需重新确认运行限制');
      await expect(dialog.getByRole('link', { name: '打开题目工作台' })).toHaveAttribute(
        'href',
        '/admin/problems/' + problemId + '?panel=test-data',
      );
      await expect(dialog.getByLabel('edge.in 原文')).toHaveJSProperty('textContent', '-2 42\n');
      await expect(dialog.getByLabel('edge.out 原文')).toHaveJSProperty('textContent', '40\n');
      await noOverflow(page);
      await page.screenshot({
        animations: 'disabled',
        path: info.outputPath(replace ? 'direct-replace.png' : 'direct-patch.png'),
      });
      if (replace) {
        await expect(dialog).toContainText('整套替换 · 3 组 → 1 组');
        state.nextConflict = true;
        const approve = dialog.getByRole('button', { name: '批准整套替换' });
        await approve.click();
        await expect(approve).toBeDisabled();
        await expect(dialog.getByText(/当前版本已变化/)).toBeVisible();
        await dialog.getByRole('button', { name: '拒绝' }).click();
      } else {
        await expect(dialog).toContainText('新增 1、修改 1、删除 1 · 3 组 → 3 组');
        await dialog.getByRole('option', { name: /edge/ }).press('ArrowDown');
        await expect(dialog.getByText('保留原输入')).toBeVisible();
        await expect(dialog.getByText('空文件')).toBeVisible();
        await dialog.getByRole('option', { name: /old/ }).click();
        await expect(dialog.getByText(/移除这组测试点/)).toBeVisible();
        await dialog.getByRole('button', { name: '批准执行' }).click();
      }
      await expect(dialog).toHaveCount(0);
      expect(state.decisions[0]).toEqual({ approve: true, digest: action.digest });
      expect(action.approved).toBe(!replace);
      expect(reads).toEqual([]);
    },
  );
}

test('查看自动保存测试点与清单历史，按原顺序展示，不重复加载原文件', async ({ page }, info) => {
  const detail = openConversation(bot.id);
  const action = proposal(detail);
  const problemId = randomUUID();
  detail.conversation.needsApproval = false;
  reply(detail, '已保存。');
  Object.assign(action, {
    tool: 'testdata_edit',
    summary: '已保存 1 组测试点',
    status: 'SUCCEEDED',
    digest: null,
    problemId,
  });
  const read = { ...action, id: randomUUID(), tool: 'testdata_list', summary: '共 1 组测试点' };
  detail.actions.unshift(read);
  await mockAdmin(page, { chats: [detail], connection: { tools: testDataTools } });
  const testDataDigest = 'b'.repeat(64);
  await page.route('**/actions/' + action.id, (route) =>
    respond(route, {
      action,
      arguments: JSON.stringify({
        problemId,
        baseDigest: 'NONE',
        mode: 'PATCH',
        changes: [{ name: 'pair', op: 'ADD', input: '2 3', output: '5' }],
      }),
      baseline: JSON.stringify({ currentCount: 0, testcaseCount: 1, rowVersion: 3 }),
      result: JSON.stringify({ testDataDigest, testcaseCount: 1, changed: true, verified: false }),
    }),
  );
  await page.route('**/actions/' + read.id, (route) =>
    respond(route, {
      action: read,
      arguments: JSON.stringify({ problemId, page: 1 }),
      baseline: null,
      result: JSON.stringify({ page: 1, testDataDigest, testcaseCount: 1, names: ['pair'] }),
    }),
  );
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: /对话详情/ }).click();
  await page.getByRole('button', { name: /工具调用 · 2/ }).click();
  await page.getByRole('button', { name: /编写私有题测试点 · 已完成/ }).click();
  const record = page.getByRole('dialog', { name: '编写私有题测试点' });
  await expect(record).toContainText('自动执行');
  await expect(record).toContainText('已保存。未独立验题');
  await expect(record.getByLabel('pair.out 原文')).toHaveText('5');
  await expect(record.getByRole('button', { name: /批准/ })).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('direct-saved.png') });
  await record.getByRole('button', { name: '关闭' }).click();
  await page.getByRole('button', { name: /查看私有题测试点 · 已完成/ }).click();
  const directory = page.getByRole('dialog', { name: '查看私有题测试点' });
  await expect(directory).toContainText('共 1 组 · 第 1 页');
  await expect(directory.getByRole('listitem')).toHaveText('pair');
  await expect(directory.getByRole('link', { name: '打开题目工作台' })).toHaveAttribute(
    'href',
    /panel=test-data/,
  );
});

test('任务详情不展示无法核对的测试点原始参数，仍允许拒绝', async ({ page }) => {
  const detail = openConversation(bot.id);
  const action = proposal(detail);
  const problemId = randomUUID();
  Object.assign(action, { tool: 'testdata_edit', summary: '编写私有题测试点', problemId });
  const state = await mockAdmin(page, { chats: [detail], connection: { tools: testDataTools } });
  await page.route('**/actions/' + action.id, (route) =>
    respond(route, {
      action,
      result: null,
      baseline: JSON.stringify({ currentCount: 0, testcaseCount: 1, rowVersion: 1 }),
      arguments: JSON.stringify({
        problemId: randomUUID(),
        baseDigest: 'NONE',
        mode: 'PATCH',
        changes: [{ op: 'ADD', name: 'edge', input: '其他题目内容', output: '不应展示' }],
      }),
    }),
  );
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: /对话详情/ }).click();
  await page
    .getByRole('tabpanel', { name: '任务' })
    .getByRole('button', { name: '核对并审批' })
    .click();
  const record = page.getByRole('dialog', { name: '编写私有题测试点' });
  await expect(record.getByText(/无法批准/)).toBeVisible();
  await expect(record.getByRole('button', { name: '批准执行' })).toBeDisabled();
  await expect(record).not.toContainText('其他题目内容');
  await record.getByRole('button', { name: '拒绝' }).click();
  await expect(record).toHaveCount(0);
  expect(state.decisions).toEqual([{ approve: false, digest: action.digest }]);
});

const driverTool = {
  ...config.tools[1]!,
  group: '运行与标定',
  name: 'problem_verify_driver',
  label: '验证评测驱动',
};

test('验证驱动、修复语言和自动公开分别授权，顾问没有执行入口', async ({ page }) => {
  const languages = { ...config.tools[1]!, name: 'problem_set_languages', label: '配置私有题语言' };
  const publish = { ...config.tools[1]!, name: 'problem_publish', label: '公开私有题' };
  const state = await mockAdmin(page, {
    bots: [],
    chats: [],
    connection: { tools: [...config.tools, driverTool, languages, publish], sandboxEnabled: true },
  });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: '创建 Bot' }).click();
  const editor = page.getByRole('dialog', { name: '创建 Bot' });
  await editor.getByRole('textbox', { name: '名称' }).fill('验证助手');
  const group = editor.getByRole('button', { name: /运行与标定/ });
  await editor.getByRole('radio', { name: '顾问' }).click();
  await expect(group).toHaveCount(0);
  await editor.getByRole('radio', { name: '协作' }).click();
  await group.click();
  const verify = editor.getByRole('checkbox', { name: /^验证评测驱动/ });
  await expect(verify).not.toBeChecked();
  await expect(verify).toHaveAccessibleName(/需审批.*自动修复还需授权/);
  await verify.press('Space');
  await editor.getByRole('radio', { name: '自主' }).click();
  await expect(verify).not.toHaveAccessibleName(/需审批/);
  await editor.getByRole('button', { name: /^题目/ }).click();
  const repair = editor.getByRole('checkbox', { name: /^配置私有题语言/ });
  await expect(repair).not.toBeChecked();
  await repair.press('Space');
  await expect(verify).toHaveAccessibleName(/失败后可修复驱动并复验/);
  await expect(editor.getByRole('switch', { name: '允许自动公开私有题' })).not.toBeChecked();
  await editor.getByRole('button', { name: '创建并对话' }).click();
  await expect(editor).toHaveCount(0);
  expect(state.bots[0]?.tools).toEqual(['catalog_statistics', driverTool.name, languages.name]);
});

const verificationTool = {
  ...driverTool,
  group: '测试数据',
  name: 'testdata_verify',
  label: '独立验证测试数据',
};

test('验证数据记录只在管理员展开后加载当次报告，读取失败可重试且不能再次批准', async ({ page }) => {
  const detail = openConversation(bot.id);
  const action = proposal(detail);
  const problemId = randomUUID();
  const jobId = randomUUID();
  const digest = '1'.repeat(64);
  const counts = { total: 2, executed: 2, passed: 1, skipped: 0, unconfirmed: 0 };
  const summary = '当前数据 · 已执行 2/2 组，通过 1 组';
  Object.assign(action, {
    tool: verificationTool.name,
    summary,
    problemId,
    jobId,
    status: 'FAILED',
    approved: true,
    decidedAt: now,
  });
  detail.conversation.needsApproval = false;
  detail.conversation.active = false;
  detail.runs[0]!.status = 'FAILED';
  const mock = await mockAdmin(page, {
    chats: [detail],
    bots: [{ ...bot, tools: [...bot.tools, verificationTool.name] }],
    connection: { tools: [...config.tools, verificationTool], sandboxEnabled: true },
  });
  const program = { kind: 'ORACLE', version: 3 };
  await page.route('**/actions/' + action.id, (route) =>
    respond(route, {
      action,
      arguments: JSON.stringify({
        ...program,
        problemId,
        source: null,
        names: [],
        cases: null,
        candidateJobId: null,
      }),
      baseline: JSON.stringify({
        ...program,
        target: 'CURRENT',
        total: 2,
        testDataDigest: digest,
        rowVersion: 3,
        fingerprint: '2'.repeat(64),
      }),
      result: JSON.stringify({
        runId: jobId,
        kind: program.kind,
        target: 'CURRENT',
        passed: false,
        stale: false,
        counts,
        failedOrdinals: [],
        reason: '独立计算结果与预期不一致。',
      }),
    }),
  );
  let requests = 0;
  await page.route(
    `**/api/admin/problems/${problemId}/test-data/verification/runs/${jobId}`,
    async (route) => {
      expect(route.request().headers()['x-expected-user-id']).toBe(owner);
      if (++requests === 1) return route.abort();
      return respond(route, {
        run: {
          ...program,
          id: jobId,
          status: 'FAILED',
          target: 'CURRENT',
          counts,
          candidateJobId: null,
          reason: null,
          createdAt: now,
          testDataDigest: digest,
          stale: true,
        },
        source: 'int main() { /* saved_program_v3 */ }',
        points: [
          {
            name: 'empty',
            verdict: 'PASSED',
            reason: null,
            expected: null,
            actual: null,
            truncated: false,
          },
          {
            name: 'sparse',
            verdict: 'MISMATCH',
            reason: null,
            expected: '[1,3,2,4]',
            actual: '[1,3,4,2]',
            truncated: false,
          },
        ],
      });
    },
  );
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/admin/agent');
  await page.getByRole('link', { name: /算法题助手/ }).click();
  await page.getByRole('button', { name: '对话详情' }).click();
  await page.getByRole('button', { name: summary + ' · 未完成 · 记录 1' }).click();
  const record = page.getByRole('dialog', { name: verificationTool.label });
  await expect(record).toContainText('独立计算结果与预期不一致');
  await expect(record).not.toContainText('sparse');
  await expect(record.getByRole('button', { name: /批准验证/ })).toHaveCount(0);
  expect(requests).toBe(0);
  await record.getByRole('button', { name: '逐组报告' }).click();
  await record.getByRole('button', { name: '重试', exact: true }).click();
  await expect(record).toContainText('以下仅为当次结果');
  await expect(record).toContainText('sparse');
  await expect(record).toContainText('[1,3,2,4]');
  await expect(record).toContainText('[1,3,4,2]');
  await expect(page.getByRole('log')).not.toContainText('sparse');
  await noOverflow(page);
  expect(requests).toBe(2);
  expect(mock.decisions).toHaveLength(0);
});

for (const scenario of ['自编对照', '程序版本不符', '无受信沙箱'] as const) {
  test('验证数据审批 · ' + scenario, async ({ page }) => {
    const detail = openConversation(bot.id);
    const action = proposal(detail);
    const tool = verificationTool;
    const problemId = randomUUID();
    Object.assign(action, { tool: tool.name, summary: tool.label, problemId });
    const state = await mockAdmin(page, {
      chats: [detail],
      bots: [{ ...bot, tools: [...bot.tools, tool.name] }],
      connection: { tools: [...config.tools, tool], sandboxEnabled: scenario !== '无受信沙箱' },
    });
    await page.route('**/actions/' + action.id, (route) =>
      respond(route, {
        action,
        result: null,
        baseline: JSON.stringify({
          kind: 'ORACLE',
          target: 'EXAMPLES',
          version: scenario === '程序版本不符' ? 1 : null,
          total: 2,
          testDataDigest: '1'.repeat(64),
          rowVersion: 2,
          fingerprint: '2'.repeat(64),
        }),
        arguments: JSON.stringify({
          problemId,
          kind: 'ORACLE',
          version: null,
          candidateJobId: null,
          names: [],
          source: 'int main(){ independent_inorder(); }',
          cases: [
            { input: '[]', expected: '[]' },
            { input: '[1,null,2,3,null,null,4]', expected: '[1,3,4,2]' },
          ],
        }),
      }),
    );
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto('/admin/agent');
    await page.getByRole('link', { name: /算法题助手/ }).click();
    await page.getByRole('button', { name: '核对并审批' }).click();
    const dialog = page.getByRole('dialog', { name: tool.label });
    const approve = dialog.getByRole('button', { name: '批准验证' });
    await expect(approve).toBeInViewport();
    if (scenario !== '自编对照') {
      await expect(approve).toBeDisabled();
      await expect(dialog).toContainText(scenario === '无受信沙箱' ? '沙箱不可用' : '无法核对程序');
      if (scenario === '程序版本不符')
        await expect(dialog).not.toContainText('independent_inorder');
      expect(state.decisions).toHaveLength(0);
      return;
    }
    await expect(dialog).toContainText('自编对照 · 核对答案 · 2 组');
    await expect(dialog).toContainText('independent_inorder');
    await expect(dialog.getByRole('list', { name: '边界用例' })).toContainText('[1,3,4,2]');
    await expect(dialog.getByRole('link', { name: '打开题目工作台' })).toHaveAttribute(
      'href',
      '/admin/problems/' + problemId + '?panel=test-data',
    );
    await noOverflow(page);
    await approve.click();
    await expect(dialog).toHaveCount(0);
    expect(state.decisions).toEqual([{ approve: true, digest: action.digest }]);
  });
}

for (const scenario of ['可核对', '语言不一致', '未启用沙箱'] as const) {
  test('驱动验证审批 · ' + scenario, async ({ page }) => {
    const detail = openConversation(bot.id);
    const action = proposal(detail);
    const tool = driverTool;
    const problemId = randomUUID();
    Object.assign(action, { tool: tool.name, summary: '验证评测驱动 · c', problemId });
    const state = await mockAdmin(page, {
      chats: [detail],
      bots: [{ ...bot, tools: [...bot.tools, tool.name] }],
      connection: { tools: [...config.tools, tool], sandboxEnabled: scenario !== '未启用沙箱' },
    });
    await page.route('**/actions/' + action.id, (route) =>
      respond(route, {
        action,
        result: null,
        baseline: JSON.stringify({
          rowVersion: 3,
          languageId: scenario === '语言不一致' ? 'java' : 'c',
          fingerprint: '3'.repeat(64),
          testDataDigest: 'b'.repeat(64),
          testcaseCount: 10,
          attempts: 1,
        }),
        arguments: JSON.stringify({
          problemId,
          languageId: 'c',
          referenceSource:
            'int* inorderTraversal(struct TreeNode* root, int* returnSize) {\n' +
            '    visit(root);\n'.repeat(24) +
            '    return result;\n}',
          wrongSource: 'return &wrong;',
          cases: [
            { input: '[]', expected: '[]' },
            { input: '[1,null,2,3]', expected: '[1,3,2]' },
            { input: '', expected: '' },
          ],
        }),
      }),
    );
    await page.setViewportSize({ width: 360, height: 680 });
    await page.goto('/admin/agent');
    await page.getByRole('link', { name: /算法题助手/ }).click();
    await expect(page.getByRole('log')).toContainText(action.summary);
    await page.getByRole('button', { name: '核对并审批' }).click();
    const dialog = page.getByRole('dialog', { name: tool.label });
    const approve = dialog.getByRole('button', { name: '批准验证' });
    if (scenario !== '可核对') {
      await expect(dialog).toContainText(scenario === '语言不一致' ? '无法核对驱动' : '沙箱不可用');
      if (scenario === '语言不一致') await expect(dialog).not.toContainText('inorderTraversal');
      await expect(approve).toBeDisabled();
      expect(state.decisions).toHaveLength(0);
      return;
    }
    await expect(dialog).toContainText('第 2 轮');
    await expect(dialog).toContainText('inorderTraversal');
    await expect(approve).toBeInViewport();
    await expect(dialog.getByRole('link', { name: '打开题目工作台' })).toHaveAttribute(
      'href',
      '/admin/problems/' + problemId + '?panel=languages',
    );
    await noOverflow(page);

    await dialog.getByRole('tab', { name: '错解' }).click();
    await expect(dialog).toContainText('return &wrong;');
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('list', { name: '边界用例' })).toContainText('[1,3,2]');
    await expect(dialog).toContainText('空输入');
    await expect(dialog).toContainText('空输出');
    await page.setViewportSize({ width: 1280, height: 820 });

    await approve.click();
    await expect(dialog).toHaveCount(0);
    expect(state.decisions).toEqual([{ approve: true, digest: action.digest }]);
  });
}

for (const mismatched of [false, true]) {
  test(
    mismatched
      ? '语言配置题号不符时不展示代码且不能批准'
      : '语言审批按门核对初始代码和驱动，只批准所见批次',
    async ({ page }) => {
      const detail = openConversation(bot.id);
      const action = proposal(detail);
      const tool = { ...config.tools[1]!, name: 'problem_set_languages', label: '配置私有题语言' };
      const problemId = randomUUID();
      Object.assign(action, { tool: tool.name, summary: tool.label, problemId });
      const state = await mockAdmin(page, {
        chats: [detail],
        bots: [{ ...bot, tools: [...bot.tools, tool.name] }],
        connection: { tools: [...config.tools, tool] },
      });
      await page.route('**/actions/' + action.id, (route) =>
        respond(route, {
          action,
          result: null,
          baseline: JSON.stringify({ rowVersion: 2, languageDigest: 'c'.repeat(64) }),
          arguments: JSON.stringify({
            problemId: mismatched ? randomUUID() : problemId,
            languages: [
              {
                languageId: 'java',
                starterCode: 'class Solution {}',
                judgeTemplate: 'public class Main {}',
              },
              {
                languageId: 'pypy',
                starterCode: 'class Solution: pass',
                judgeTemplate: 'from solution import Solution',
              },
            ],
          }),
        }),
      );
      await page.setViewportSize({ width: 360, height: 700 });
      await page.goto('/admin/agent');
      await page.getByRole('link', { name: /算法题助手/ }).click();
      await page.getByRole('button', { name: '核对并审批' }).click();
      const dialog = page.getByRole('dialog', { name: tool.label });
      const save = dialog.getByRole('button', { name: '批准保存语言' });
      if (mismatched) {
        await expect(dialog).toContainText('无法核对题目与语言配置');
        await expect(dialog).not.toContainText('Solution');
        await expect(save).toBeDisabled();
        expect(state.decisions).toHaveLength(0);
        return;
      }
      await expect(dialog.getByRole('link', { name: '打开题目工作台' })).toHaveAttribute(
        'href',
        '/admin/problems/' + problemId + '?panel=languages',
      );
      await dialog.getByRole('button', { name: /java · 初始代码和驱动/ }).click();
      await expect(dialog.getByText('class Solution {}', { exact: true })).toBeVisible();
      await expect(dialog.getByText('public class Main {}', { exact: true })).toBeVisible();
      await dialog.getByRole('button', { name: /pypy · 初始代码和驱动/ }).click();
      await expect(dialog.getByText('from solution import Solution')).toBeVisible();
      await noOverflow(page);
      await save.click();
      await expect(dialog).toHaveCount(0);
      expect(state.decisions).toEqual([{ approve: true, digest: action.digest }]);
    },
  );
}

test('环境感知按 Bot 逐项开启，不随已有只读能力自动开通', async ({ page }) => {
  const tools = [
    { ...config.tools[0]!, name: 'resource_list', group: '环境感知', label: '浏览资源' },
    { ...config.tools[0]!, name: 'condition_wait', group: '环境感知', label: '等待条件' },
  ];
  const state = await mockAdmin(page, {
    bots: [],
    chats: [],
    connection: { tools: [...config.tools, ...tools] },
  });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: '创建 Bot' }).click();
  const editor = page.getByRole('dialog', { name: '创建 Bot' });
  await editor.getByRole('textbox', { name: '名称' }).fill('环境助手');
  await editor.getByRole('button', { name: /环境感知/ }).click();
  const browse = editor.getByRole('checkbox', { name: /^浏览资源/ });
  await expect(browse).not.toBeChecked();
  await expect(browse).toHaveAccessibleName(/仅提供元信息/);
  await browse.press('Space');
  await expect(editor.getByRole('checkbox', { name: /^等待条件/ })).not.toBeChecked();
  await editor.getByRole('button', { name: '创建并对话' }).click();
  await expect(editor).toHaveCount(0);
  expect(state.bots[0]?.tools).toEqual(['catalog_statistics', 'resource_list']);
});

test('窄屏可查看等待截止时间与复验范围，恢复后不再显示等待中', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  const detail = openConversation(bot.id);
  const action = proposal(detail);
  const run = detail.runs[0]!;
  action.status = 'WAITING';
  action.tool = 'condition_wait';
  detail.conversation.needsApproval = false;
  run.status = 'WAITING';
  detail.messages[0]!.text = '检查 Java 版，离线时等它上线';
  const reason = '等待 java 节点上线';
  run.workspace = {
    version: 2,
    plan: '检查 Java 驱动',
    progress: '已核对预期',
    requirements: [],
    delivery: 'GENERAL',
    problemId: randomUUID(),
    testcaseCount: 10,
    targetLanguageIds: ['java'],
    languages: [],
    ready: false,
    limitsReady: true,
    published: false,
    checkedAt: now,
    sourceSequences: [1],
    waiting: { reason, deadline: now },
    dataVerification: {
      runId: randomUUID(),
      target: 'EXAMPLES',
      kind: 'ORACLE',
      stale: false,
      passed: false,
      failedOrdinals: [2],
      reason: '请按首批输入和顺序完整复验。',
      counts: { total: 3, executed: 3, passed: 2, skipped: 0, unconfirmed: 0 },
      coverage: {
        originalTotal: 8,
        originalOrdinals: [5, 6, 7],
        changedOrdinals: [7],
        fullBatch: false,
        unchangedRounds: 1,
        verdictCounts: { PASSED: 2, MISMATCH: 1 },
      },
    },
  };
  await mockAdmin(page, { chats: [detail] });
  await page.goto('/admin/agent');
  await page.getByRole('link', { name: /算法题助手/ }).click();
  await page.getByRole('button', { name: /对话详情/ }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText(reason);
  await expect(drawer).toContainText('等待至');
  await expect(drawer).toContainText('局部复验');
  await expect(drawer).toContainText('本批对应 5、6、7');
  await expect(drawer).toContainText('按原组号 第 6 组');
  await expect(drawer).toContainText('已调整预期 · 原第 7 组');
  await drawer.getByRole('button', { name: '查看原始要求' }).press('Enter');
  await expect(drawer.getByRole('list', { name: '原始要求' })).toContainText('离线时等它上线');
  await noOverflow(page);
  await page.keyboard.press('Escape');
  delete run.workspace.waiting;
  run.status = 'RUNNING';
  action.status = 'SUCCEEDED';
  await page.reload();
  await page.getByRole('button', { name: /对话详情/ }).click();
  await expect(drawer).toContainText('局部复验');
  await expect(drawer).not.toContainText('等待至');
});

test('工作区按业务核对结果区分草稿和可提交题，追问不会挤出第二条交付记录', async ({ page }) => {
  const detail = openConversation(bot.id);
  const action = proposal(detail);
  const problemId = randomUUID();
  action.status = 'SUCCEEDED';
  action.problemId = problemId;
  detail.conversation.needsApproval = false;
  const run = detail.runs[0]!;
  run.workspace = {
    version: 2,
    plan: '整理题面后准备测试点',
    requirements: ['覆盖负数和空树'],
    progress: '题面已保存',
    delivery: 'PUBLISHED',
    problemId,
    testcaseCount: 0,
    targetLanguageIds: null,
    languages: [],
    limitsReady: false,
    ready: false,
    published: false,
    checkedAt: now,
  };
  await mockAdmin(page, { chats: [detail] });
  await page.goto('/admin/agent');
  await expect(page.getByText('尚无正式测试数据')).toBeVisible();
  await expect(page.getByRole('button', { name: '去作答' })).toHaveCount(0);
  await page.getByRole('button', { name: '对话详情' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText('覆盖负数和空树')).toBeVisible();
  await expect(drawer.getByText('整理题面后准备测试点')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  run.workspace = {
    ...run.workspace,
    version: 5,
    progress: '已上线',
    testcaseCount: 8,
    limitsReady: true,
    ready: true,
    published: true,
  };
  detail.actions.push({
    ...action,
    id: randomUUID(),
    status: 'FAILED',
    problemId: null,
    summary: '标识冲突',
  });
  detail.actions.unshift({ ...action, id: randomUUID(), tool: 'problem_publish' });
  detail.actions.push({
    ...action,
    id: randomUUID(),
    tool: 'catalog_statistics',
    status: 'CANCELLED',
    digest: null,
    summary: '要求已更新，原计划失效。',
  });
  reply(detail, '可以正式提交了。');
  await page.setViewportSize({ width: 360, height: 720 });
  await page.reload();
  const log = page.getByRole('log');
  await expect(log.getByText('8 组测试数据 · 已公开')).toHaveCount(1);
  await expect(log.getByRole('link', { name: '题目工作台' })).toHaveAttribute(
    'href',
    '/admin/problems/' + problemId,
  );
  await expect(log.getByRole('button', { name: '去作答' })).toBeVisible();
  await expect(page.getByRole('button', { name: '对话详情', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '对话详情', exact: true }).click();
  await expect(page.getByText('已交付，过程中有 1 次尝试未成功')).toBeVisible();
  const superseded = drawer.getByRole('button', { name: /查看题库分布 · 已取消/ });
  await expect(drawer).not.toContainText('次取消');
  await expect(superseded).toHaveCount(0);
  await drawer.getByRole('button', { name: /工具调用 · 4/ }).click();
  await expect(superseded).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(log.getByRole('link', { name: '打开草稿' })).toHaveCount(0);
  expect(await log.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  const later = {
    ...run,
    id: randomUUID(),
    workspace: { ...run.workspace, published: false, progress: '待公开' },
  };
  detail.runs.unshift(later);
  detail.actions.unshift({ ...action, id: randomUUID(), runId: later.id, tool: 'problem_check' });
  await page.reload();
  await expect(log.getByText('8 组测试数据 · 待公开')).toHaveCount(1);
  await expect(log.getByRole('link', { name: '打开草稿' })).toHaveCount(1);
  await expect(log.getByRole('button', { name: '去作答' })).toHaveCount(0);
  later.workspace = {
    ...later.workspace,
    ready: false,
    limitsReady: false,
    targetLanguageIds: ['cpp', 'java'],
    languages: [
      {
        languageId: 'cpp',
        displayName: 'C++',
        configured: true,
        online: true,
        limitsReady: true,
        ready: true,
        reason: null,
      },
      {
        languageId: 'java',
        displayName: 'Java',
        configured: true,
        online: true,
        limitsReady: false,
        ready: false,
        reason: '整题执行预算超限',
      },
    ],
  };
  await page.reload();
  await expect(log.getByText('8 组测试数据 · 1/2 门语言就绪')).toBeVisible();
  await expect(log.getByRole('button', { name: '去作答' })).toHaveCount(0);
  await page.getByRole('button', { name: '对话详情', exact: true }).click();
  const languages = drawer.getByRole('list', { name: '语言就绪情况' });
  await expect(languages.getByRole('listitem')).toHaveCount(2);
  await expect(languages).toContainText('整题执行预算超限');
  await noOverflow(page);
  await page.keyboard.press('Escape');
  later.workspace.limitsReady = true;
  later.workspace.progress = 'Java 驱动未通过验证';
  later.workspace.dataVerification = {
    runId: randomUUID(),
    kind: 'ORACLE',
    target: 'EXAMPLES',
    passed: true,
    stale: false,
    counts: { total: 3, executed: 3, passed: 3, skipped: 0, unconfirmed: 0 },
    reason: null,
    failedOrdinals: [],
  };
  const checked = later.workspace.dataVerification;
  let reports = 0;
  await page.route(
    `**/api/admin/problems/${problemId}/test-data/verification/runs/${checked.runId}`,
    (route) => {
      reports += 1;
      expect(route.request().method()).toBe('GET');
      expect(route.request().headers()['x-expected-user-id']).toBe(owner);
      return respond(route, {
        run: {
          id: checked.runId,
          status: 'SUCCEEDED',
          kind: checked.kind,
          target: checked.target,
          counts: checked.counts,
          version: null,
          candidateJobId: null,
          reason: null,
          createdAt: now,
          testDataDigest: 'b'.repeat(64),
          stale: false,
        },
        source: 'int main() { /* report_snapshot */ }',
        points: ['1', '2', '3'].map((name) => ({
          name,
          verdict: 'PASSED',
          reason: null,
          expected: null,
          actual: null,
          truncated: false,
        })),
      });
    },
  );
  later.workspace.languages = later.workspace.languages.map((row, index) => ({
    ...row,
    ready: true,
    limitsReady: true,
    reason: null,
    driverVerification: {
      status: index === 0 ? 'PASSED' : 'FAILED',
      attempts: index === 0 ? 2 : 1,
      passed: index === 0 ? 22 : 3,
      total: 22,
      edge: { total: 6, executed: 6, passed: index === 0 ? 6 : 3, skipped: 0, unconfirmed: 0 },
      formal: {
        total: 16,
        executed: index === 0 ? 16 : 0,
        passed: index === 0 ? 16 : 0,
        skipped: index === 0 ? 0 : 16,
        unconfirmed: 0,
      },
      reason: index === 0 ? null : '错解 · 边界用例，第 1 组得到 AC，预期 WA。',
    },
  }));
  await page.reload();
  await expect(log.getByText('8 组测试数据 · 驱动验证通过 1/2')).toBeVisible();
  await expect(log.getByRole('button', { name: '去作答' })).toHaveCount(0);
  await page.getByRole('button', { name: '对话详情', exact: true }).click();
  await expect(languages).toContainText('已通过 · 22/22 · 第 2 轮');
  await expect(languages).toContainText('未通过 · 3/22 · 第 1 轮');
  await expect(languages).toContainText('正式数据 · 执行 0/16 · 通过 0 · 未执行 16');
  await expect(drawer).toContainText('自编对照 · 核对答案 · 已通过');
  await expect(drawer).toContainText('执行 3/3 · 通过 3');
  expect(reports).toBe(0);
  const receipt = drawer.getByRole('button', { name: '逐组报告' });
  await receipt.press('Enter');
  await expect(drawer).toContainText('实际执行 3 组');
  await drawer.getByRole('button', { name: '当次程序与指纹' }).click();
  await expect(drawer.getByText(/report_snapshot/)).toBeVisible();
  await noOverflow(page);
  await receipt.press('Enter');
  await expect(drawer.getByText(/report_snapshot/)).toHaveCount(0);
  expect(reports).toBe(1);
  await expect(languages).toContainText('预期 WA');
  await expect(drawer.getByRole('article').first()).not.toContainText('已交付');
  await noOverflow(page);
  await page.keyboard.press('Escape');
  later.workspace.languages[1]!.driverVerification = {
    status: 'BLOCKED',
    attempts: 2,
    passed: 0,
    total: 22,
    reason: '隔离节点繁忙，请稍后重试。',
  };
  await page.reload();
  await page.getByRole('button', { name: '对话详情', exact: true }).click();
  await expect(languages).toContainText('验证受阻 · 0/22 · 第 2 轮');
  await expect(languages).toContainText('隔离节点繁忙');
  await expect(drawer.getByRole('article').first()).not.toContainText('已交付');
  await noOverflow(page);
});

test('批量授权题目和切换自主模式都不会隐式同意自动公开', async ({ page }) => {
  const publish = { ...config.tools[1]!, name: 'problem_publish', label: '公开私有题' };
  await mockAdmin(page, { connection: { tools: [...config.tools, publish] } });
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  const editor = page.getByRole('dialog');
  const allow = editor.getByRole('switch', { name: '允许申请公开私有题' });
  await expect(allow).not.toBeChecked();
  const selectAll = editor.getByRole('checkbox', { name: '授权全部题目工具' });
  await selectAll.press('Space');
  await expect(allow).not.toBeChecked();
  await allow.press('Space');
  await expect(allow).toBeChecked();
  await editor.getByRole('radio', { name: '自主' }).click();
  const auto = editor.getByRole('switch', { name: '允许自动公开私有题' });
  await expect(auto).not.toBeChecked();
  await auto.press('Space');
  await expect(auto).toBeChecked();
});
