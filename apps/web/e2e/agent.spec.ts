/// <reference lib="dom" />

import { randomUUID } from 'node:crypto';

import { expect, type Page, type Route, test } from '@playwright/test';

import type {
  AgentAction,
  AgentBot,
  AgentConfig,
  AgentConfigUpdateWritable,
  AgentDecision,
  AgentDetail,
  AgentMemory,
  AgentMessageRequest,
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
  name: '算法题助手',
  avatar: 'CODE',
  instructions: '先核对题库，给出新题和样例。',
  maxSteps: 12,
  tokenBudget: 100000,
  memoryEnabled: true,
  version: 1,
  updatedAt: now,
  tools: ['catalog_statistics', 'problem_create'],
};
const config: AgentConfig = {
  enabled: true,
  tasksEnabled: true,
  hasApiKey: true,
  baseUrl: 'https://api.openai.com/v1',
  version: 1,
  model: 'test-model',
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
  enabled: false,
  hasApiKey: false,
  model: null,
  baseUrl: null,
  version: 0,
};
function openConversation(botId: string, title = 'A + B 的出题计划'): AgentDetail {
  return {
    conversation: {
      id: randomUUID(),
      botId,
      title,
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
function ongoing(detail: AgentDetail, status: 'RUNNING' | 'WAITING' = 'RUNNING') {
  const id = randomUUID();
  detail.runs.unshift({
    id,
    status,
    objective: '准备一道整数加法题',
    parentId: null,
    steps: 1,
    inputTokens: 480,
    outputTokens: 42,
    createdAt: now,
    updatedAt: now,
  });
  detail.messages.push({
    id: randomUUID(),
    sequence: 1,
    role: 'USER',
    text: '准备一道整数加法题',
    clientMessageId: randomUUID(),
    artifactId: null,
    runId: id,
    createdAt: now,
  });
  detail.conversation.active = true;
  return id;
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
function problem(route: Route, status: number) {
  return route.fulfill({
    status,
    contentType: 'application/problem+json',
    headers,
    json: {
      status,
      type: 'about:blank',
      title: '需要重新核对',
      code: 'CONFLICT',
      detail: '当前版本已变化。',
      meta: { requestId },
    },
  });
}

async function mockAdmin(
  page: Page,
  options: { chats?: AgentDetail[]; bots?: AgentBot[]; connection?: Partial<AgentConfig> } = {},
) {
  const bots = options.bots ?? [bot];
  const chats = options.chats ?? [openConversation(bot.id)];
  const captured = {
    bots,
    chats,
    connection: { ...config, ...options.connection },
    updates: [] as AgentConfigUpdateWritable[],
    cleared: [] as number[],
    sent: [] as AgentMessageRequest[],
    decisions: [] as AgentDecision[],
    memories: [] as AgentMemory[],
    unexpected: [] as string[],
    nextConflict: false,
    nextError: false,
    delta: '',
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
    if (path === '/config') {
      const current = captured.connection;
      if (read) return respond(route, current);
      if (method === 'DELETE') {
        expect(url.searchParams.get('version')).toBe(String(current.version));
        captured.cleared.push(current.version);
        Object.assign(current, unconfigured, { version: current.version + 1 });
        return noContent();
      }
      expect(method).toBe('PUT');
      const update = req.postDataJSON() as AgentConfigUpdateWritable;
      captured.updates.push(update);
      if (update.version !== current.version) return problem(route, 409);
      Object.assign(current, {
        enabled: current.tasksEnabled,
        baseUrl: update.baseUrl,
        hasApiKey: true,
        model: update.model,
        version: current.version + 1,
      });
      return respond(route, current);
    }
    if (path === '/bots' && read) return respond(route, { items: bots });
    if (path === '/bots' || /^\/bots\/[a-f0-9-]+$/.test(path)) {
      const item = {
        ...(req.postDataJSON() as AgentBot),
        id: method === 'PUT' ? path.split('/')[2]! : randomUUID(),
        updatedAt: now,
        version: 2,
      };
      const index = bots.findIndex((b) => b.id === item.id);
      if (index >= 0) bots[index] = item;
      else bots.unshift(item);
      return respond(route, item);
    }
    if (path === '/conversations' && read)
      return respond(route, { items: chats.map((c) => c.conversation) });
    if (path === '/conversations') {
      const d = openConversation((req.postDataJSON() as { botId: string }).botId, '新对话');
      chats.unshift(d);
      return respond(route, d.conversation);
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
    if (path.endsWith('/events')) {
      captured.calls++;
      const event = { conversationId: d.conversation.id, revision: d.conversation.revision };
      const delta = captured.delta;
      captured.delta = '';
      const data = delta
        ? { ...event, runId: d.runs[0]?.id, type: 'DELTA', text: delta }
        : { ...event, runId: null, type: 'CHANGE', text: null };
      return route.fulfill({
        contentType: 'text/event-stream',
        headers,
        body: 'data:' + JSON.stringify(data) + '\n\n',
      });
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
        runId: d.runs[0]?.id ?? null,
        artifactId: null,
        createdAt: new Date().toISOString(),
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
      const action = d.actions[0]!;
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
    if (path.includes('/artifacts/'))
      return respond(route, { artifact: d.artifacts[0]!, content: 'int main() { return 0; }' });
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
  state.delta = '开始检查已有题目…';
  detail.conversation.revision++;
  await page.reload();
  await expect(page.getByText('开始检查已有题目…')).toBeVisible();
  await text.fill('先看语言');
  await text.press('Shift+Enter');
  await text.pressSequentially('C++');
  await text.press('Enter');
  await text.fill('再看提交');
  await text.press('Enter');
  await expect.poll(() => state.sent.map((m) => m.text)).toEqual(['先看语言\nC++', '再看提交']);
  await expect(text).toBeFocused();
  expect(Object.keys(state.sent[0]!).sort()).toEqual(['clientMessageId', 'text']);
  expect(state.sent[0]!.clientMessageId).not.toBe(state.sent[1]!.clientMessageId);
  state.nextError = true;
  await text.fill('请加上节点');
  await text.press('Enter');
  await page.getByRole('button', { name: '重试发送' }).click();
  await expect(page.getByRole('button', { name: '重试发送' })).toHaveCount(0);
  await expect.poll(() => state.sent.length).toBe(4);
  expect(state.sent[2]).toEqual(state.sent[3]);
  await expect(page.getByText('请加上节点', { exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: '停止任务' }).click();
  await expect(page.getByRole('button', { name: '停止任务' })).toHaveCount(0);
  expect(state.chats[0]?.runs[0]?.status).toBe('CANCELLED');
  expect(state.unexpected).toEqual([]);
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
      await expect(page.getByText('草稿已就绪。', { exact: true })).toBeVisible();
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
  const history = page.getByRole('button', { name: '历史对话' });
  await history.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '运营助手', exact: true }).click();
  await dialog.getByRole('link', { name: '看一下判题节点' }).click();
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
  await page.keyboard.press('Escape');
  await history.click();
  await dialog.getByRole('button', { name: '算法题助手', exact: true }).click();
  await dialog.getByRole('link', { name: 'A + B 的出题计划' }).click();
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
  await expect(page.getByText('准备一道整数加法题')).toBeVisible();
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
  await page.getByRole('button', { name: '核对并审批' }).click();
  const dialog = page.getByRole('dialog');
  const accept = dialog.getByRole('button', { name: '批准执行' });
  const reload = dialog.getByRole('button', { name: '重新核对数据' });
  await expect(reload).toBeVisible();
  await expect(dialog.getByText('追加 · 2 组候选')).toBeVisible();
  await expect(dialog.getByText(/仅生成答案，未独立验题/)).toBeVisible();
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

test('未修改 Bot 时不能误停任务，改动再撤销恢复原状态', async ({ page }) => {
  await mockAdmin(page);
  await page.goto('/admin/agent');
  await page.getByRole('button', { name: 'Bot 设置' }).click();
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: '保存设置' });
  const instructions = dialog.getByRole('textbox', { name: '工作指令' });
  await expect(save).toBeDisabled();
  await instructions.fill('检查本周题库');
  await expect(save).toBeEnabled();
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
  const link = page.getByRole('link', { name: '打开题目' });
  await expect(link).toHaveAttribute('href', '/admin/problems/' + action.problemId);
  await expect(link).toHaveAttribute('target', '_blank');
  let fail = true;
  await page.route('**/api/admin/agent/conversations/' + detail.conversation.id, (route) =>
    fail ? problem(route, 503) : route.fallback(),
  );
  detail.conversation.revision++;
  await expect(page.getByRole('button', { name: '重新同步' })).toBeVisible({ timeout: 15000 });
  await expect(text).toHaveValue('未发送的补充说明');
  fail = false;
  await page.getByRole('button', { name: '重新同步' }).click();
  await expect(page.getByText('对话暂未同步')).toHaveCount(0);
  await expect(text).toHaveValue('未发送的补充说明');
});

test('@core 从 Bot 设置接入模型并保持创建草稿，密钥不会回填', async ({ page }, info) => {
  const state = await mockAdmin(page, { bots: [], chats: [], connection: unconfigured });
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), themeStorageKey);
  await page.goto('/admin/agent');
  await expect(page.getByRole('button', { name: '模型连接' })).toBeVisible();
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
  await expect(open).toContainText('gpt-4.1-mini');
  expect(state.updates).toEqual([
    { version: 0, baseUrl: 'https://api.openai.com/v1', apiKey: key, model: 'gpt-4.1-mini' },
  ]);
  await editor.getByRole('button', { name: '创建并对话' }).click();
  const text = page.getByRole('textbox', { name: '消息' });
  await expect(text).toBeEnabled();
  await text.fill('尚未发送');
  const connection = page.getByRole('button', { name: /模型连接，当前为/ });
  await connection.click();
  await expect(input).toHaveValue('');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('connection-saved.png') });
  await dialog.getByRole('textbox', { name: '模型名' }).fill('other-model');
  await dialog.getByRole('button', { name: '保存连接' }).click();
  await expect(connection).toContainText('other-model');
  expect(state.updates[1]).toEqual({
    version: 1,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'other-model',
  });
  await expect(text).toHaveValue('尚未发送');
  expect(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href])),
  ).not.toContain(key);
  expect(state.sent).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('@core 窄屏更换模型地址须输入新密钥，确认清除后立即停用并保留消息草稿', async ({
  page,
}, info) => {
  const state = await mockAdmin(page);
  await page.setViewportSize({ width: 320, height: 620 });
  await page.goto('/admin/agent');
  const text = page.getByRole('textbox', { name: '消息' });
  await text.fill('待发草稿');
  const connection = page.getByRole('button', { name: /模型连接，当前为/ });
  await connection.click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  const address = dialog.getByRole('textbox', { name: /接口地址/ });
  const secret = dialog.getByLabel('API Key', { exact: true });
  const save = dialog.getByRole('button', { name: '保存连接' });
  await expect(save).toBeDisabled();
  await address.fill('http://api.example.test/v1');
  await save.click();
  await expect(dialog.getByText(/请填写公网 HTTPS 地址/)).toBeVisible();
  const baseUrl = 'https://api.example.test/v1';
  await address.fill(baseUrl);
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
  expect(state.updates).toEqual([{ baseUrl, apiKey: key, model: config.model, version: 1 }]);
  await connection.click();
  await expect(address).toHaveValue(baseUrl);
  await expect(secret).toHaveValue('');
  await dialog.getByRole('button', { name: '清除连接' }).click();
  await confirm.getByRole('button', { name: '继续编辑' }).click();
  expect(state.cleared).toEqual([]);
  await dialog.getByRole('button', { name: '清除连接' }).click();
  await confirm.getByRole('button', { name: '确认清除' }).click();
  await expect(text).toBeDisabled();
  await expect(text).toHaveValue('待发草稿');
  await page.getByRole('button', { name: '设置模型连接' }).click();
  await expect(secret).toHaveValue('');
  expect(state.cleared).toEqual([2]);
  expect(state.sent).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('模型连接版本冲突先保留输入，放弃后加载新版本，取消不会写入', async ({ page }) => {
  const state = await mockAdmin(page);
  await page.goto('/admin/agent');
  const connection = page.getByRole('button', { name: /模型连接，当前为/ });
  await connection.click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
  const model = dialog.getByRole('textbox', { name: '模型名' });
  await model.fill('old-draft');
  const key = dialog.getByLabel('API Key', { exact: true });
  await key.fill(randomUUID());
  Object.assign(state.connection, { version: 2, model: 'saved-elsewhere' });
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
  await expect(connection).toContainText('saved-elsewhere');
  expect(state.updates.length).toBe(1);
  expect(state.sent).toEqual([]);
});

test('任务停用或已存密钥无法读取时提示不同原因，未启用任务仍可更新连接', async ({ page }) => {
  const state = await mockAdmin(page, { connection: { enabled: false } });
  await page.goto('/admin/agent');
  await expect(page.getByText(/无法读取已保存的 API Key/)).toBeVisible();
  state.connection.tasksEnabled = false;
  await page.reload();
  await expect(page.getByText(/任务服务未启用/)).toBeVisible();
  await page.getByRole('button', { name: /模型连接，当前为/ }).click();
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
  await page.getByRole('button', { name: /模型连接，当前为/ }).click();
  const dialog = page.getByRole('dialog', { name: '模型连接' });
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
