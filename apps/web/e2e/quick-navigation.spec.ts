import { expect, type Route, test } from '@playwright/test';

const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const id = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772';
const time = '2026-12-07T01:00:00Z';
const publicProblem = {
  problemId: id,
  slug: 'range-sum',
  title: '区间求和',
  codeMode: 'ACM',
  difficulty: 'EASY',
  tags: ['数组'],
  statementMarkdown: '求一段连续区间的和。',
  inputDescriptionMarkdown: '整数序列。',
  outputDescriptionMarkdown: '区间和。',
  constraintsMarkdown: null,
  hintMarkdown: null,
  samples: [],
  allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: 'int main() {}' }],
};

function success(route: Route, data: object, meta: object = {}) {
  return route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    json: { data, meta: { requestId, ...meta } },
  });
}

test('public quick navigation restores focus, discards stale queries, and returns to the matching catalog row', async ({
  page,
}) => {
  let adminReads = 0;
  const paletteChunks: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/admin/')) adminReads += 1;
    if (/\/quick-navigation-content-[^/]+\.js$/.test(request.url())) {
      paletteChunks.push(request.url());
    }
  });
  await page.route('**/api/auth/session', (route) => success(route, { authenticated: false }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/problems/range-sum', (route) => success(route, publicProblem));
  await page.route('**/api/problems/range-sum/languages', (route) =>
    success(route, { items: publicProblem.allowedLanguages }),
  );
  let release = () => {};
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/problems?**', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q');
    if (query === 'range-sum') await delayed;
    return success(
      route,
      { items: [publicProblem] },
      { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
    );
  });

  await page.goto('/');
  const from = page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '题库', exact: true });
  await from.focus();
  expect(paletteChunks).toHaveLength(0);
  await page.keyboard.press('ControlOrMeta+k');
  const dialog = page.getByRole('dialog', { name: '快速跳转' });
  const search = dialog.getByRole('combobox', { name: '搜索题目或页面' });
  await expect(search).toBeFocused();
  expect(paletteChunks).toHaveLength(1);
  await expect(dialog.getByText('管理后台')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(from).toBeFocused();

  await page.getByRole('button', { name: '快速跳转', exact: true }).click();
  await expect(search).toBeFocused();
  const searchTop = await search.evaluate((element) => element.getBoundingClientRect().top);
  await search.fill('区间');
  const result = dialog.getByRole('option', { name: /区间求和/ });
  await expect(result).toBeVisible();
  expect(await search.evaluate((element) => element.getBoundingClientRect().top)).toBe(searchTop);
  const newSearch = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get('q') === 'range-sum',
  );
  await search.fill('range-sum');
  await newSearch;
  await expect(result).toHaveCount(0);
  await search.press('Enter');
  await expect(dialog).toBeVisible();
  release();
  await expect(result).toBeVisible();
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute(
    'aria-activedescendant',
    (await result.getAttribute('id')) ?? '',
  );
  await search.press('Enter');

  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/problems/range-sum' &&
      Boolean(url.searchParams.get('catalog')?.includes('range-sum')),
  );
  await expect(dialog).toBeHidden();
  const breadcrumb = page.getByRole('navigation', { name: '面包屑' });
  await breadcrumb.getByRole('link', { name: '题库', exact: true }).click();
  await expect(page.getByRole('link', { name: '区间求和', exact: true })).toBeFocused();
  expect(adminReads).toBe(0);
});

test('admin quick navigation opens private work and tools by keyboard without stacking on another dialog', async ({
  page,
}) => {
  const problem = {
    ...publicProblem,
    id,
    title: '私有区间题',
    visibility: 'PRIVATE',
    status: 'ACTIVE',
    hasTestData: false,
    testData: null,
    createdAt: time,
    updatedAt: time,
    publishedAt: null,
    rowVersion: 1,
  };
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id,
        username: 'quick-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: time,
        updatedAt: time,
        rowVersion: 0,
      },
    }),
  );
  await page.route('**/api/admin/judging/judge-nodes', (route) => success(route, { items: [] }));
  await page.route('**/api/admin/problems?**', (route) =>
    success(
      route,
      { items: [problem] },
      { pagination: { kind: 'page', page: 1, size: 20, totalElements: 1, totalPages: 1 } },
    ),
  );
  await page.route(`**/api/admin/problems/${id}`, (route) => success(route, problem));
  await page.route(`**/api/admin/problems/${id}/limits`, (route) =>
    success(route, { languages: [] }),
  );
  await page.route(`**/api/admin/problems/${id}/publish-check`, (route) =>
    success(route, {
      ready: false,
      checks: [{ code: 'TEST_DATA', passed: false, message: '请导入测试数据。' }],
    }),
  );
  await page.route('**/api/admin/languages', (route) => success(route, { items: [] }));

  await page.goto('/admin');
  const trigger = page.getByRole('button', { name: '快速跳转', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '快速跳转' });
  const search = dialog.getByRole('combobox', { name: '搜索题目或页面' });
  await search.fill('私有区间');
  await expect(dialog.getByRole('option', { name: /私有区间题.*私有/ })).toBeVisible();
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page.getByLabel('题目标题')).toHaveValue('私有区间题');

  await trigger.click();
  await search.fill('公开检查');
  await expect(dialog.getByRole('option', { name: '打开公开检查' })).toBeVisible();
  await search.press('ArrowDown');
  await search.press('Enter');
  const checks = page.getByRole('region', { name: '检查与公开' });
  await expect(checks).toBeVisible();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('panel') === 'publish' &&
      Boolean(url.searchParams.get('list')?.includes('私有区间')),
  );
  await page.keyboard.press('ControlOrMeta+k');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(checks).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: '基础信息', exact: true }).click();
  await expect(checks).toBeHidden();
  const title = page.getByLabel('题目标题');
  await title.fill('');
  await trigger.click();
  await search.fill('总览');
  await search.press('ArrowDown');
  await search.press('Enter');
  const leave = page.getByRole('dialog', { name: '离开前确认未提交内容' });
  await expect(leave).toBeVisible();
  await leave.getByRole('button', { name: '留在工作台' }).click();
  await expect(title).toHaveValue('');
  await expect(page).toHaveURL((url) => url.pathname === `/admin/problems/${id}`);
});
