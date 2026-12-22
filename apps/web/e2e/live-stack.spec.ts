import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { expect, type Locator, type Page, test } from '@playwright/test';
import { z } from 'zod';

function button(scope: Page | Locator, name: string) {
  return scope.getByRole('button', { name, exact: true });
}

async function login(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('用户名').fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  // 登录会整页跳转，核对新页面实际使用的会话，避免导航后再读取上一页的响应体。
  const [session] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/session')),
    button(page, '登录').click(),
  ]);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  const user = z.object({ id: z.uuid(), username: z.literal(username), role: z.string() });
  return z.object({ data: z.object({ user }) }).parse(await session.json()).data.user;
}

async function firstLogin(page: Page, username: string, temporary: string) {
  await login(page, username, temporary);
  const next = randomUUID();
  await page.getByLabel('当前密码').fill(temporary);
  await page.getByLabel('新密码（至少 12 位）').fill(next);
  await page.getByLabel('确认新密码').fill(next);
  await button(page, '修改密码并退出').click();
  await page.waitForURL(/\/login/);
  return login(page, username, next);
}

async function createLearner(admin: Page, username: string) {
  await admin.goto('/admin/users');
  await button(admin, '新建账号').click();
  const dialog = admin.getByRole('dialog', { name: '新建账号' });
  await dialog.getByLabel('用户名').fill(username);
  await button(dialog, '创建账号').click();
  const credential = admin.getByRole('dialog', { name: '一次性临时密码' });
  const temporary = await credential.locator('code').innerText();
  await button(credential, '我已保存，关闭').click();
  return temporary;
}

async function createProblem(page: Page, title: string, slug: string) {
  await page.goto('/admin/problems');
  await button(page, '新建题目').click();
  await page.getByLabel('题目标题').fill(title);
  await page.getByLabel('题目标识').fill(slug);
  await page.getByRole('button', { name: /初始语言\*?$/ }).click();
  await page.getByRole('option', { name: 'C++', exact: true }).click();
  await button(page, '创建题目').click();
  await page.waitForURL(/admin\/problems\/[0-9a-f-]{36}/);
}

async function publish(page: Page, title: string, slug: string, zip: string) {
  await createProblem(page, title, slug);
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const write = async (name: string, text: string) => {
    const editor = field(name);
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await page.keyboard.insertText(text);
  };
  await write('题目正文', '给定两个整数 L 和 R，求从 L 到 R 的所有整数之和，包含两个端点。');
  await write('输入说明', '一行两个整数 L 和 R，用空格分隔。');
  await write('输出说明', '输出一个整数，表示区间内所有整数的和。');
  if (!(await field('样例 1输入').isVisible())) await button(page, '添加样例').click();
  await write('样例 1输入', '1 4');
  await write('样例 1输出', '10');
  await page.keyboard.press('Control+s');
  await expect(page.getByText(/^已保存/).first()).toBeVisible();

  await button(page.getByRole('toolbar', { name: '出题步骤' }), '测试数据').click();
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  await button(data, 'ZIP 导入').click();
  await data.getByLabel('测试数据 ZIP').setInputFiles(zip);
  await button(data, '设置运行限制').click();
  const limits = page.getByRole('region', { name: '运行限制', exact: true });
  await limits.getByLabel('CPU 时间').fill('1000');
  await limits.getByLabel('内存').fill('256');
  await button(limits, '保存限制').click();
  await expect(limits.getByText('运行限制已保存')).toBeVisible();
  await page
    .getByRole('button', { name: /公开检查$/ })
    .first()
    .click();
  await button(page, '公开题目').click();
  await expect(page.getByRole('link', { name: '查看已公开题面' })).toBeVisible();
}

async function solve(page: Page, title: string, slug: string) {
  await page.goto('/problems');
  await page.getByText(title, { exact: true }).first().click();
  await page.waitForURL((url) => url.pathname === '/problems/' + slug);
  const editor = page.getByRole('textbox', { name: /^C\+\+ 代码编辑器/ });
  await expect(editor).toBeVisible();
  await editor.press('ControlOrMeta+a');
  await page.keyboard.insertText(
    '#include <iostream>\nint main() {\n    long long l, r;\n    std::cin >> l >> r;\n    std::cout << (r - l + 1) * (l + r) / 2 << "\\n";\n}\n',
  );
  await button(page, '运行').click();
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible({ timeout: 25_000 });
  await button(page, '提交').click();
  const result = page.getByRole('region', { name: '本次提交结果' });
  await expect(result).toContainText('AC', { timeout: 30_000 });
  await expect(result).toContainText('通过 7 / 7');
  await page.getByRole('button', { name: /账号菜单，learner/ }).click();
  await page.getByRole('menuitem', { name: '提交记录' }).click();
  await page.waitForURL(/\/submissions/);
  await page.reload();
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
}

function settings(baseURL?: string) {
  const zip = process.env.CHERRY_LIVE_ZIP;
  if (!zip || !baseURL || baseURL !== process.env.CHERRY_LIVE_ORIGIN)
    throw new Error('开发环境未初始化');
  const password = readFileSync(
    new URL('../../../.local/dev/admin-password', import.meta.url),
    'utf8',
  ).trim();
  return { zip, password, origin: baseURL };
}

const peer = process.env.CHERRY_LIVE_PEER;

test(`${peer ? '两位管理员' : '两个独立管理会话'}合并题面，过期 ZIP 不能替换刚写入的测试点`, async ({
  page,
  browser,
  baseURL,
}) => {
  const { zip, password, origin } = settings(baseURL);
  const id = randomUUID().slice(0, 8);
  const title = '协同编辑 ' + id;
  const other = await browser.newPage({ baseURL: origin, viewport: page.viewportSize() });
  try {
    const [author, reviewer] = await Promise.all([
      login(page, 'admin', password),
      peer
        ? firstLogin(other, peer, readFileSync(join(dirname(zip), 'peer-password'), 'utf8'))
        : login(other, 'admin', password),
    ]);
    expect(author.role).toBe('ADMIN');
    expect(reviewer.role).toBe('ADMIN');
    expect(author.id !== reviewer.id).toBe(Boolean(peer));
    await createProblem(page, title, 'collab-' + id);
    await other.goto(page.url());
    const heading = other.getByLabel('题目标题');
    await expect(heading).toHaveValue(title);
    const hint = (p: Page) => p.getByRole('textbox', { name: '提示', exact: true });
    const saved = (p: Page) =>
      p.waitForResponse(
        (r) => r.request().method() === 'PATCH' && r.url().endsWith(new URL(p.url()).pathname),
        { timeout: 15000 },
      );
    await button(page, '添加提示').click();
    await hint(page).click();
    const first = saved(page);
    await page.keyboard.insertText('留意负数');
    await page.keyboard.press('Control+s');
    const write = await first;
    expect(write.ok()).toBe(true);
    expect(await write.request().headerValue('x-expected-user-id')).toBe(author.id);
    const conflict = saved(other);
    await heading.fill(title + ' 修订');
    const stale = await conflict;
    expect(stale.status()).toBe(409);
    expect(await stale.request().headerValue('x-expected-user-id')).toBe(reviewer.id);
    expect(await stale.json()).toMatchObject({ code: 'ROW_VERSION_CONFLICT' });
    await button(other, '对比修改').click();
    const merged = saved(other);
    await button(other, '合并到题面').click();
    const accepted = await merged;
    expect(accepted.ok()).toBe(true);
    expect(await accepted.request().headerValue('x-expected-user-id')).toBe(reviewer.id);
    await other.reload();
    await expect(heading).toHaveValue(title + ' 修订');
    await expect(hint(other)).toHaveText('留意负数');

    await page.reload();
    for (const session of [page, other]) {
      await button(session.getByRole('toolbar', { name: '出题步骤' }), '测试数据').click();
      await expect(button(session, 'ZIP 导入')).toBeVisible();
    }
    await button(other, 'ZIP 导入').click();
    await button(page, '手写测试点').click();
    const caseName = page.getByLabel('测试点名称');
    await caseName.fill('only');
    await caseName.press('Enter');
    await page.getByRole('textbox', { name: 'only.in' }).fill('1 2');
    await page.getByRole('textbox', { name: 'only.out' }).fill('3');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.getByText(/已保存 1 组测试数据/).first()).toBeVisible();

    const upload = other.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().endsWith('/test-data'),
      { timeout: 15000 },
    );
    await other.getByLabel('测试数据 ZIP').setInputFiles(zip);
    const rejected = await upload;
    expect(await rejected.request().headerValue('x-test-data-base')).toBe('NONE');
    expect(await rejected.request().headerValue('x-expected-user-id')).toBe(reviewer.id);
    expect(rejected.status()).toBe(409);
    expect(await rejected.json()).toMatchObject({ code: 'TEST_DATA_CHANGED' });
    await expect(other.getByText(/重新选择 ZIP/)).toBeVisible();
    await other.reload();
    const order = other.getByRole('list', { name: '判题顺序' });
    await expect(order.getByRole('listitem')).toHaveCount(1);
    await button(order, 'only.in').click();
    await expect(other.getByRole('textbox', { name: 'only.in' })).toHaveText('1 2');
    await expect(other.getByRole('textbox', { name: 'only.out' })).toHaveText('3');
  } finally {
    await other.close();
  }
});

test('真实服务从 ZIP 出题、公开到运行、判题与历史', async ({ page, browser, baseURL }) => {
  const { zip, password, origin } = settings(baseURL);
  const id = randomUUID().slice(0, 8);
  const title = '连续整数求和 ' + id;
  const slug = 'interval-sum-' + id;
  const user = 'learner' + id;
  await login(page, 'admin', password);
  const temporary = await createLearner(page, user);
  await test.step('管理员通过公开检查', () => publish(page, title, slug, zip));

  const learner = await browser.newPage({ baseURL: origin, viewport: page.viewportSize() });
  try {
    await firstLogin(learner, user, temporary);
    await test.step('普通账号作答并重新加载提交记录', () => solve(learner, title, slug));
  } finally {
    await learner.close();
  }
});
