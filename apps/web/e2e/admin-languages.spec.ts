import type { Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';

const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const timestamp = '2026-10-18T01:22:51.534471';
const prefix = '#include <bits/stdc++.h>\nusing namespace std;\n';

async function success(route: Route, data: object, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({ data, meta: { requestId } }),
  });
}

async function mockAdmin(page: Page) {
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
        username: 'root-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: '2026-08-26T01:00:00Z',
        updatedAt: '2026-08-26T01:00:00Z',
        rowVersion: 0,
      },
    }),
  );
  await page.route('**/api/auth/csrf', (route) =>
    success(route, { token: 'csrf-token-that-is-long-enough', headerName: 'X-CSRF-Token' }),
  );
}

test('an administrator opens a language from the list, edits its prefix and confirms the save', async ({
  page,
}) => {
  let current = { id: 'cpp', displayName: 'C++', solutionPrefix: prefix, updatedAt: timestamp };
  let saved: { solutionPrefix: string; expectedUpdatedAt: string } | undefined;
  await mockAdmin(page);
  await page.route('**/api/admin/languages', (route) => success(route, { items: [current] }));
  await page.route('**/api/admin/languages/cpp', async (route) => {
    saved = route.request().postDataJSON() as typeof saved;
    current = {
      ...current,
      solutionPrefix: saved!.solutionPrefix,
      updatedAt: '2026-10-18T02:00:00.000001',
    };
    await success(route, current);
  });

  await page.goto('/admin');
  await page
    .getByRole('navigation', { name: '管理主导航' })
    .getByRole('link', { name: '语言' })
    .click();
  await expect(page).toHaveURL(/\/admin\/languages$/);
  const row = page
    .getByRole('region', { name: '语言' })
    .getByRole('listitem')
    .filter({ hasText: 'C++' });
  await expect(row).toContainText('cpp');
  await expect(row.getByRole('link', { name: 'C++' })).toHaveAccessibleDescription(
    /cpp.*公共前缀\s*2 行/,
  );
  await row.getByRole('link', { name: 'C++' }).click();

  await expect(page).toHaveURL(/\/admin\/languages\/cpp$/);
  await expect(page.getByRole('heading', { level: 1, name: 'C++' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '核心代码题共用的前缀代码' })).toBeVisible();
  const breadcrumb = page.getByRole('navigation', { name: /breadcrumb|面包屑/i });
  await expect(breadcrumb.getByRole('link', { name: '语言' })).toBeVisible();
  const save = page
    .getByRole('region', { name: '前缀代码' })
    .getByRole('button', { name: '保存', exact: true });
  await expect(save).toBeDisabled();

  await page.getByRole('textbox', { name: 'C++ 前缀代码' }).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('using ll = long long;');
  await expect(page.getByRole('status').filter({ hasText: '未保存' })).toHaveText('未保存');
  await page.getByRole('button', { name: '对照已保存版本' }).click();
  const savedVersion = page.getByRole('textbox', { name: '已保存版本', exact: true });
  await expect(savedVersion).toHaveAttribute('aria-readonly', 'true');
  await expect(savedVersion.locator('.cm-line')).toHaveText(prefix.split('\n'));
  await expect(savedVersion).toHaveCSS('line-height', '24px');
  await expect(page.getByRole('textbox', { name: 'C++ 前缀代码' })).toContainText('using ll');
  await page.keyboard.press('ControlOrMeta+s');
  const dialog = page.getByRole('dialog', { name: '保存 C++ 前缀代码' });
  await expect(dialog).toContainText('已设置限制的题目会在公开检查里提示重新检查');
  expect(saved).toBeUndefined();
  await dialog.getByRole('button', { name: '保存' }).click();

  // 末尾的换行由页面补上；并发前提是读到的 updatedAt。
  await expect
    .poll(() => saved)
    .toEqual({
      solutionPrefix: `${prefix}using ll = long long;\n`,
      expectedUpdatedAt: timestamp,
    });
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: '未保存' })).toHaveCount(0);
  await expect(save).toBeDisabled();
});

test('a refreshed language version preserves the current edit and blocks stale saves', async ({
  page,
}) => {
  await mockAdmin(page);
  let current = { id: 'cpp', displayName: 'C++', solutionPrefix: prefix, updatedAt: timestamp };
  await page.route('**/api/admin/languages', (route) => success(route, { items: [current] }));
  await page.clock.install();
  await page.goto('/admin/languages/cpp');
  const editor = page.getByRole('textbox', { name: 'C++ 前缀代码' });
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('using ll = long long;');
  await page.getByRole('button', { name: '对照已保存版本' }).click();
  current = {
    ...current,
    solutionPrefix: '#include <map>\n',
    updatedAt: '2026-10-18T02:00:00.000001',
  };
  await page.clock.fastForward(35_000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  const savedVersion = page.getByRole('textbox', { name: '已保存版本', exact: true });
  await expect(savedVersion).toHaveAttribute('aria-readonly', 'true');
  await expect(savedVersion.locator('.cm-line')).toHaveText(current.solutionPrefix.split('\n'));
  await expect(savedVersion).toHaveCSS('line-height', '24px');
  await expect(editor).toContainText('using ll');
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('当前输入仍保留');
});

test('leaving with an unsaved prefix asks first, and a stale window is told to reload', async ({
  page,
}) => {
  await mockAdmin(page);
  await page.route('**/api/admin/languages', (route) =>
    success(route, {
      items: [{ id: 'cpp', displayName: 'C++', solutionPrefix: prefix, updatedAt: timestamp }],
    }),
  );
  await page.route('**/api/admin/languages/cpp', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/problem+json',
      headers: { 'X-Request-Id': requestId },
      body: JSON.stringify({
        type: 'urn:cherry-oj:problem:row-version-conflict',
        title: '资源冲突',
        status: 409,
        detail: '前缀已被其他窗口修改，请重新加载。',
        instance: `urn:cherry-oj:request:${requestId}`,
        code: 'ROW_VERSION_CONFLICT',
        meta: { requestId },
      }),
    }),
  );

  await page.goto('/admin/languages/cpp');
  await page.getByRole('textbox', { name: 'C++ 前缀代码' }).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('#include <ranges>');

  await page
    .getByRole('navigation', { name: '管理主导航' })
    .getByRole('link', { name: '题目' })
    .click();
  const leave = page.getByRole('dialog', { name: '离开前确认未保存内容' });
  await leave.getByRole('button', { name: '留在此页' }).click();
  const editor = page.getByRole('region', { name: '前缀代码' });
  await expect(page).toHaveURL(/\/admin\/languages\/cpp$/);

  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await page
    .getByRole('dialog', { name: '保存 C++ 前缀代码' })
    .getByRole('button', { name: '保存' })
    .click();
  await expect(page.getByRole('alert')).toContainText('前缀已被其他窗口修改，请重新加载。');
  await expect(editor.getByRole('button', { name: '保存', exact: true })).toBeDisabled();
  await editor.getByRole('button', { name: '放弃改动并重新加载' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: '还原' })).toBeDisabled();
});

test('a large language catalog stays searchable across editing, switching and returning', async ({
  page,
}) => {
  const items = Array.from({ length: 50 }, (_, i) => ({
    id: 'lang-' + i,
    displayName: 'Runtime ' + i,
    solutionPrefix: i === 49 ? '\n' : prefix,
    updatedAt: timestamp,
  }));
  await mockAdmin(page);
  await page.route('**/api/admin/languages', (route) => success(route, { items }));
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto('/admin/languages');
  const search = page.getByRole('searchbox', { name: '搜索语言' });
  await search.pressSequentially('LANG-4');
  await expect(page.getByText('匹配 11 / 50 门')).toBeVisible();
  await page.reload();
  await expect(search).toHaveValue('LANG-4');
  const last = page.getByRole('link', { name: 'Runtime 49' });
  await expect(last).toHaveAccessibleDescription(/lang-49.*公共前缀\s*仅空白/);
  await expect(last.getByText('—')).toBeVisible();
  await last.click();
  const editor = page.getByRole('textbox', { name: 'Runtime 49 前缀代码' });
  await editor.click();
  await page.keyboard.insertText('draft');
  const change = async () => {
    await page.getByRole('button', { name: '切换语言' }).click();
    await expect(search).toBeFocused();
    await search.fill('lang-42');
    await expect(page.getByRole('menuitem')).toHaveCount(1);
    await search.press('ArrowDown');
    await page.keyboard.press('Enter');
  };
  await change();
  const leave = page.getByRole('dialog', { name: '离开前确认未保存内容' });
  await leave.getByRole('button', { name: '留在此页' }).click();
  await expect(editor).toContainText('draft');
  await change();
  await leave.getByRole('button', { name: '放弃并离开' }).click();
  await expect(page.getByRole('heading', { name: 'Runtime 42' })).toBeVisible();
  await page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '语言' })
    .click();
  await expect(search).toHaveValue('LANG-4');
  await expect(page.getByRole('link', { name: 'Runtime 42' })).toBeFocused();
  await search.fill('absent');
  await page.getByRole('button', { name: '清除搜索' }).click();
  await expect(page).toHaveURL(/\/admin\/languages$/);
  await expect(page.getByRole('region', { name: '语言' }).getByRole('listitem')).toHaveCount(50);
});
