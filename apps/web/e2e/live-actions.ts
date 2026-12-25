import type { Locator, Page } from '@playwright/test';
import { z } from 'zod';

export function button(scope: Page | Locator, name: string) {
  return scope.getByRole('button', { name, exact: true });
}

export async function login(page: Page, username: string, password: string) {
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

export async function createProblem(page: Page, title: string, slug: string) {
  await page.goto('/admin/problems');
  await button(page, '新建题目').click();
  await page.getByLabel('题目标题').fill(title);
  await page.getByLabel('题目标识').fill(slug);
  await page.getByRole('button', { name: /初始语言\*?$/ }).click();
  await page.getByRole('option', { name: 'C++', exact: true }).click();
  await button(page, '创建题目').click();
  await page.waitForURL(/admin\/problems\/[0-9a-f-]{36}/);
}

export async function uploadCases(page: Page, zip: string) {
  await button(page.getByRole('toolbar', { name: '出题步骤' }), '测试数据').click();
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  await button(data, 'ZIP 导入').click();
  await data.getByLabel('测试数据 ZIP').setInputFiles(zip);
  await button(data, '设置运行限制').click();
}
