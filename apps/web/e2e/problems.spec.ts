import type { Locator, Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';

import type { AdminProblem, AdminProblemSummary } from '../src/generated/api/types.gen.js';

const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const problemId = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772';
const canary = 's3://private-bucket/reference-source.cpp';

async function success(route: Route, data: object, meta: object = {}) {
  await route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({ data, meta: { requestId, ...meta } }),
  });
}

async function codeMirrorModifier(page: Page) {
  return page.evaluate(() =>
    /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? 'Meta' : 'Control',
  );
}

// 建题对话框的语言选项来自管理端语言接口；有两门语言，才能测出"必须明确选择、不默认取第一项"。
const platformLanguages = [
  {
    id: 'c',
    displayName: 'C',
    solutionPrefix: '#include <stdio.h>\n',
    updatedAt: '2026-11-02T00:00:00Z',
  },
  {
    id: 'cpp',
    displayName: 'C++',
    solutionPrefix: '#include <bits/stdc++.h>\nusing namespace std;\n',
    updatedAt: '2026-11-02T00:00:00Z',
  },
];

const publishChecksWaitingForData = {
  language: { code: 'LANGUAGE', passed: false, message: '测试数据就绪后才能检查语言。' },
  node: { code: 'ONLINE_JUDGE_NODE', passed: false, message: '测试数据就绪后才能检查节点。' },
  calibration: { code: 'CALIBRATION', passed: false, message: '测试数据就绪后才能检查运行限制。' },
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/problems/*/languages', (route) =>
    success(route, { items: [{ id: 'cpp', displayName: 'C++', starterCode: 'int main() {}' }] }),
  );
  await page.route('**/api/admin/languages', (route) =>
    success(route, { items: platformLanguages }),
  );
  await page.route(`**/api/admin/problems/${problemId}/authoring/jobs`, (route) =>
    route.request().method() === 'GET' ? success(route, { items: [] }) : route.fallback(),
  );
});

async function anonymous(page: Page) {
  await page.route('**/api/auth/session', (route) => success(route, { authenticated: false }));
}

async function noCalibration(page: Page) {
  await page.route(`**/api/admin/problems/${problemId}/limits`, (route) =>
    success(route, {
      languages: [
        {
          languageId: 'cpp',
          limitSource: null,
          cpuNs: null,
          memoryBytes: null,
          clockNs: null,
          calibrationId: null,
          cpuCapped: false,
          memoryCapped: false,
          unavailableReason: 'NO_CALIBRATION',
        },
      ],
    }),
  );
}

const summary = {
  problemId,
  slug: 'two-sum',
  title: '两数之和：一段很长但仍然能够换行显示的中文题目标题',
  difficulty: 'EASY',
  tags: ['数组', '哈希表'],
  codeMode: 'ACM',
  allowedLanguages: [{ id: 'cpp', displayName: 'C++' }],
  storageRef: canary,
};

test('@core the catalog batches private progress, retries it independently and switches accounts', async ({
  page,
}) => {
  const firstUser = 'd0e35399-6487-4ac8-8138-8d5bd60eb003';
  const secondUser = 'd0e35399-6487-4ac8-8138-8d5bd60eb004';
  let owner = firstUser;
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id: owner,
        username: 'catalog-user',
        role: 'USER',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: '2026-09-07T01:00:00Z',
        updatedAt: '2026-09-07T01:00:00Z',
        rowVersion: 0,
      },
    }),
  );
  const items = [
    summary,
    { ...summary, problemId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65773', slug: 'sum', title: '求和' },
    {
      ...summary,
      problemId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65774',
      slug: 'max',
      title: '最大值',
    },
  ];
  const ids = items.map((item) => item.problemId);
  await page.route('**/api/problems?**', (route) =>
    success(route, { items }, { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } }),
  );
  const requests: { owner: string | undefined; ids: string[] }[] = [];
  let incomplete = true;
  await page.route('**/api/submissions/progress?**', (route) => {
    const request = route.request();
    const expectedUser = request.headers()['x-expected-user-id'];
    requests.push({
      owner: expectedUser,
      ids: new URL(request.url()).searchParams.getAll('problemId'),
    });
    const statuses = ['SOLVED', 'ATTEMPTED', 'UNATTEMPTED'];
    const progress = ids.map((id, index) => ({
      problemId: id,
      status: expectedUser === firstUser ? statuses[index] : 'UNATTEMPTED',
    }));
    return success(route, { items: incomplete ? progress.slice(1) : progress });
  });

  await page.goto('/problems');
  const catalog = page.getByRole('region', { name: '题目列表' });
  const first = catalog.getByRole('link', { name: summary.title });
  await expect(catalog.getByRole('alert')).toHaveText('暂时无法获取作答进度');
  await expect(first).toHaveAttribute('href', '/problems/two-sum');
  await expect(catalog.getByText('未作答')).toHaveCount(0);
  incomplete = false;
  await catalog.getByRole('button', { name: '重试' }).click();
  await expect(first).toHaveAccessibleDescription('已通过');
  await expect(catalog.getByRole('link', { name: '求和' })).toHaveAccessibleDescription('已尝试');
  await expect(catalog.getByRole('link', { name: '最大值' })).toHaveAccessibleDescription('未作答');
  expect(requests).toEqual([
    { owner: firstUser, ids },
    { owner: firstUser, ids },
  ]);

  await page.setViewportSize({ width: 320, height: 720 });
  await expect(catalog.getByText('已通过')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  owner = secondUser;
  await page.clock.setFixedTime(Date.now() + 60_000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(first).toHaveAccessibleDescription('未作答');
  await expect(catalog.getByText('未作答')).toHaveCount(3);
  expect(requests).toContainEqual({ owner: secondUser, ids });
});

test('anonymous URL filters restore and a real detail link stays safe at 320px', async ({
  page,
}) => {
  await anonymous(page);
  const progressRequests: string[] = [];
  await page.route('**/api/submissions/progress?**', (route) => {
    progressRequests.push(route.request().url());
    return route.abort();
  });
  await page.route('**/api/problems?**', (route) =>
    success(
      route,
      { items: [summary] },
      { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
    ),
  );
  await page.route('**/api/problems/two-sum', (route) =>
    success(route, {
      problemId,
      slug: 'two-sum',
      codeMode: 'ACM',
      title: summary.title,
      difficulty: 'EASY',
      tags: ['数组'],
      statementMarkdown: '# 题意\n\n`a + b`\n\n<img src=x onerror="alert(1)">',
      inputDescriptionMarkdown: '两个整数。',
      outputDescriptionMarkdown: '输出和。',
      constraintsMarkdown: null,
      hintMarkdown: null,
      samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
      allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: 'int main() {}' }],
      storageRef: canary,
    }),
  );

  const catalog = new URLSearchParams({
    q: '两数',
    tag: '数组',
    difficulty: 'EASY',
    sort: 'TITLE_ASC',
    size: '20',
    cursor: 'next-batch',
  });
  await page.goto(`/problems?${catalog}`);
  await expect(page.getByRole('searchbox', { name: '关键词' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: '关键词' })).toHaveValue('两数');
  const difficulties = page.getByRole('group', { name: '难度筛选', exact: true });
  const easy = difficulties.getByRole('button', { name: '简单', exact: true });
  await expect(easy).toHaveAttribute('aria-pressed', 'true');
  await easy.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(easy).toBeFocused();
  await expect(easy).not.toHaveCSS('box-shadow', 'none');
  await expect(easy).toHaveCSS('box-shadow', /0px 0px 0px 4px/);
  await expect(page.getByRole('link', { name: /两数之和/ })).toHaveAttribute(
    'href',
    /^\/problems\/two-sum\?catalog=/,
  );
  await page.getByRole('link', { name: /两数之和/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/problems\/two-sum(?:\?|$)/);
  await expect(page.getByRole('heading', { name: '题意' })).toBeVisible();
  // 题面里不可信的 <img> 不得渲染；页头的品牌标志不算。
  await expect(page.locator('main img')).toHaveCount(0);
  await expect(page.getByText(canary)).toHaveCount(0);
  expect(
    await page.evaluate(
      (secret) => ({
        dom: document.documentElement.innerHTML.includes(secret),
        local: JSON.stringify(localStorage).includes(secret),
        session: JSON.stringify(sessionStorage).includes(secret),
        url: location.href.includes(secret),
      }),
      canary,
    ),
  ).toEqual({ dom: false, local: false, session: false, url: false });

  await page.setViewportSize({ width: 320, height: 720 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);

  await page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题库' })
    .click();
  await expect(page.getByRole('searchbox', { name: '关键词' })).toHaveValue('两数');
  await expect(easy).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /排序$/ })).toContainText('标题');
  await expect(page).toHaveURL(/cursor=next-batch/);
  await expect(page).toHaveURL(/#problem-two-sum$/);
  await expect(page.getByRole('link', { name: /两数之和/ })).toBeFocused();
  expect(progressRequests).toEqual([]);

  await page.getByRole('button', { name: '更多筛选', exact: true }).press('Enter');
  await expect(page.getByRole('searchbox', { name: '标签' })).toHaveValue('数组');
  await page.getByRole('searchbox', { name: '关键词' }).fill('数组练习');
  await page.getByRole('searchbox', { name: '标签' }).fill('哈希表');
  await difficulties.getByRole('button', { name: '中等', exact: true }).click();
  await expect(page.getByRole('searchbox', { name: '关键词' })).toHaveValue('数组练习');
  await expect(page.getByRole('searchbox', { name: '标签' })).toHaveValue('哈希表');
  expect(new URL(page.url()).searchParams.get('q')).toBe('两数');
  const [searchRequest] = await Promise.all([
    page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === '/api/problems' && url.searchParams.get('q') === '数组练习';
    }),
    page.getByRole('button', { name: '搜索', exact: true }).click(),
  ]);
  expect(new URL(searchRequest.url()).searchParams.getAll('tag')).toEqual(['哈希表']);
  await expect(page).toHaveURL(/difficulty=MEDIUM/);
  await expect(page).not.toHaveURL(/cursor=/);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
});

test('opens more catalog filters by keyboard and retains the narrowing after returning at 320px', async ({
  page,
}) => {
  await anonymous(page);
  await page.setViewportSize({ width: 320, height: 720 });
  const other = {
    ...summary,
    problemId: 'e27f407a-7d10-4615-b392-b13e249af918',
    slug: 'count-paths',
    title: '路径统计',
    allowedLanguages: [{ id: 'c', displayName: 'C' }],
  };
  await page.route('**/api/problems?**', (route) => {
    const language = new URL(route.request().url()).searchParams.get('language');
    const items = language === 'cpp' ? [summary] : [summary, other];
    return success(
      route,
      { items },
      { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
    );
  });
  await page.route(`**/api/problems/${summary.slug}`, (route) =>
    success(route, {
      ...summary,
      statementMarkdown: '给定两个整数，求它们的和。',
      inputDescriptionMarkdown: '两个整数。',
      outputDescriptionMarkdown: '输出和。',
      constraintsMarkdown: null,
      hintMarkdown: null,
      samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
      allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: '' }],
    }),
  );
  await page.goto('/problems');
  const moreFilters = page.getByRole('button', { name: '更多筛选', exact: true });
  const easy = page.getByRole('button', { name: '简单', exact: true });
  const language = page.getByRole('button', { name: /语言$/ });
  const result = page.getByRole('link', { name: summary.title, exact: true });
  const otherResult = page.getByRole('link', { name: other.title, exact: true });
  await expect(page.getByRole('searchbox', { name: '关键词' })).toBeInViewport();
  await expect(easy).toBeInViewport();
  await expect(moreFilters).toHaveAttribute('aria-expanded', 'false');
  await expect(language).toBeHidden();
  await expect(otherResult).toBeVisible();

  await moreFilters.press('Enter');
  await expect(moreFilters).toHaveAttribute('aria-expanded', 'true');
  await expect(moreFilters).toBeFocused();
  await expect(language).toBeVisible();
  const tags = page.getByRole('searchbox', { name: '标签', exact: true });
  await tags.fill('未应用标签');
  await moreFilters.press('Enter');
  await expect(moreFilters).toHaveAttribute('aria-expanded', 'false');
  await expect(tags).toBeHidden();
  await moreFilters.press('Enter');
  await expect(tags).toHaveValue('未应用标签');
  await language.press('Enter');
  await page.getByRole('option', { name: 'C++', exact: true }).press('Enter');
  await expect(otherResult).toBeHidden();
  await easy.press('Enter');
  await expect(easy).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('language') === 'cpp' && url.searchParams.get('difficulty') === 'EASY',
  );

  await result.press('Enter');
  await expect(page).toHaveURL(/\/problems\/two-sum\?catalog=/);
  await page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题库', exact: true })
    .click();
  await expect(easy).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '移除语言筛选 C++' })).toBeVisible();
  await expect(language).toBeHidden();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('language') === 'cpp' &&
      url.searchParams.get('difficulty') === 'EASY' &&
      url.hash === '#problem-two-sum',
  );
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('invalid cursor is rendered as an error instead of an empty library', async ({ page }) => {
  await anonymous(page);
  await page.route('**/api/problems?**', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/problem+json',
      headers: { 'X-Request-Id': requestId },
      body: JSON.stringify({
        type: 'urn:cherry-oj:problem:invalid-cursor',
        title: '游标无效',
        status: 400,
        code: 'INVALID_CURSOR',
        instance: `urn:cherry-oj:request:${requestId}`,
        meta: { requestId },
      }),
    }),
  );
  await page.goto('/problems?cursor=bad&sort=UPDATED_DESC&size=20');
  await expect(page.getByText('题库游标已失效')).toBeVisible();
  await expect(page.getByText('题库还没有公开题目')).toHaveCount(0);
});

test('switches problems by keyboard inside the current catalog page at 320px', async ({ page }) => {
  await anonymous(page);
  await page.setViewportSize({ width: 320, height: 720 });
  const next = {
    ...summary,
    problemId: 'e27f407a-7d10-4615-b392-b13e249af918',
    slug: 'array-sum',
    title: '数组求和',
  };
  for (const problem of [summary, next]) {
    await page.route(`**/api/problems/${problem.slug}`, (route) =>
      success(route, {
        ...problem,
        statementMarkdown: '求整数之和。',
        inputDescriptionMarkdown: '两个整数。',
        outputDescriptionMarkdown: '输出和。',
        constraintsMarkdown: null,
        hintMarkdown: null,
        samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
        allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: '' }],
      }),
    );
  }
  const calls: URLSearchParams[] = [];
  await page.route('**/api/problems?**', (route) => {
    calls.push(new URL(route.request().url()).searchParams);
    return success(
      route,
      { items: [summary, next] },
      { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
    );
  });

  const catalog = { q: '和', tag: ['数组'], sort: 'TITLE_ASC', size: 20, cursor: 'next-batch' };
  const search = new URLSearchParams({
    catalog: JSON.stringify(catalog),
    submissionId: '83a090aa-b769-4bcc-bbd3-3230a02f7834',
  });
  await page.goto(`/problems/two-sum?${search}`);
  const trigger = page.getByRole('button', { name: /^切换题目，当前题目 两数之和/ });
  await expect(trigger).toBeVisible();
  expect(calls).toHaveLength(0);
  await trigger.press('Enter');

  const menu = page.getByRole('menu', { name: /^切换题目，当前题目 两数之和/ });
  await expect(menu.getByRole('menuitem', { name: /两数之和/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(calls).toHaveLength(1);
  expect(Object.fromEntries(calls[0] ?? [])).toEqual({ ...catalog, size: '20', tag: '数组' });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: next.title })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/problems\/array-sum\?catalog=/);
  await expect(page).not.toHaveURL(/submissionId=/);
  expect(JSON.parse(new URL(page.url()).searchParams.get('catalog') ?? '{}')).toEqual(catalog);
  await expect(page.getByRole('button', { name: '切换题目，当前题目 数组求和' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('a new search preserves the previous public rows without allowing stale navigation', async ({
  page,
}) => {
  await anonymous(page);
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/problems?**', async (route) => {
    const searching = new URL(route.request().url()).searchParams.has('q');
    if (searching) await pending;
    return success(
      route,
      { items: searching ? [] : [summary] },
      {
        pagination: { kind: 'cursor', nextCursor: searching ? null : 'more', hasMore: !searching },
      },
    );
  });
  await page.goto('/problems');
  const input = page.getByRole('searchbox', { name: '关键词' });
  const original = page.getByText(summary.title, { exact: true });
  await expect(original).toBeVisible();
  await input.fill('无匹配标题');
  await input.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: '正在更新…' })).toBeVisible();
  await expect(input).toBeFocused();
  await expect(original).toBeVisible();
  await expect(page.getByRole('link', { name: summary.title })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '下一批' })).toBeDisabled();
  await input.fill('下次搜索');
  release();
  await expect(page.getByText('没有符合筛选的题目')).toBeVisible();
  await expect(input).toHaveValue('下次搜索');
  await expect(input).toBeFocused();
  await expect(original).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: '题库分页' })).toHaveCount(0);
});

test('a catalog return link finds its row after the batch finishes loading', async ({ page }) => {
  await anonymous(page);
  const items = [
    ...Array.from({ length: 12 }, (_, index) => ({
      ...summary,
      problemId: `5f16b8c1-9c31-4d46-a2aa-${String(index).padStart(12, '0')}`,
      slug: `catalog-practice-${index}`,
      title: `练习题 ${index}`,
    })),
    summary,
  ];
  let showBatch = () => {};
  const pending = new Promise<void>((resolve) => {
    showBatch = resolve;
  });
  await page.route('**/api/problems?**', async (route) => {
    await pending;
    await success(
      route,
      { items },
      { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
    );
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/problems?cursor=second#problem-two-sum');
  await expect(
    page.getByText('正在加载题库…', { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  showBatch();
  const originalRow = page.getByRole('link', { name: summary.title });
  await expect(originalRow).toBeInViewport();
  await expect(originalRow).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(originalRow).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('link', { name: '练习题 11' })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByRole('link', { name: '练习题 0' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('button', { name: '预览题面 · 练习题 0', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: '练习题 1', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(originalRow).toBeFocused();
  const keywords = page.getByRole('searchbox', { name: '关键词' });
  await keywords.fill('未应用的关键词');
  await page.keyboard.press('Home');
  await expect(keywords).toBeFocused();
  await expect(keywords).toHaveValue('未应用的关键词');
  await page.getByRole('button', { name: /排序$/ }).click();
  await page.getByRole('option', { name: '标题', exact: true }).click();
  await expect(page).not.toHaveURL(/#problem-two-sum/);
  await expect(page.getByRole('button', { name: /排序$/ })).toBeFocused();
});

test('catalog tag shortcuts combine with applied filters while preserving unfinished search text', async ({
  page,
}) => {
  await anonymous(page);
  await page.route('**/api/problems?**', (route) =>
    success(
      route,
      { items: [summary] },
      { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
    ),
  );
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/problems?tag=数组&cursor=second&sort=TITLE_ASC');

  await page.getByRole('button', { name: '更多筛选', exact: true }).press('Enter');
  await page.getByRole('searchbox', { name: '关键词' }).fill('草稿关键词');
  await page.getByRole('searchbox', { name: '标签' }).fill('树，图');
  const tag = page.getByRole('group', { name: '本批标签' }).getByRole('button', { name: '哈希表' });
  await tag.focus();
  await tag.press('Enter');
  await expect(tag).toHaveAttribute('aria-pressed', 'true');
  const appliedFilters = page.getByRole('group', { name: '已应用筛选' });
  await expect(appliedFilters.getByRole('button', { name: '移除标签筛选 数组' })).toBeVisible();
  await expect(appliedFilters.getByRole('button', { name: '移除标签筛选 哈希表' })).toBeVisible();
  await expect(page).not.toHaveURL(/cursor=/);
  await expect(page.getByRole('searchbox', { name: '关键词' })).toHaveValue('草稿关键词');
  await expect(page.getByRole('searchbox', { name: '标签' })).toHaveValue('树，图');

  await appliedFilters.getByRole('button', { name: '移除标签筛选 数组' }).press('Enter');
  await expect(page.getByRole('heading', { name: '搜索结果' })).toBeFocused();
  await expect(appliedFilters.getByRole('button', { name: '移除标签筛选 数组' })).toHaveCount(0);
  await expect(page.getByRole('searchbox', { name: '标签' })).toHaveValue('树，图');

  const [searchRequest] = await Promise.all([
    page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === '/api/problems' && url.searchParams.get('q') === '草稿关键词';
    }),
    page.getByRole('searchbox', { name: '关键词' }).press('Enter'),
  ]);
  expect(new URL(searchRequest.url()).searchParams.getAll('tag')).toEqual(['树', '图']);
  await appliedFilters.getByRole('button', { name: '清除筛选' }).click();
  await expect(page.getByRole('button', { name: /排序$/ })).toContainText('标题');
  await expect(page.getByRole('searchbox', { name: '关键词' })).toBeEmpty();
});

test('the 320px admin problem list keeps long rows readable and clears an empty search', async ({
  page,
}) => {
  const timestamp = '2026-11-26T01:00:00Z';
  const problems: AdminProblemSummary[] = Array.from({ length: 42 }, (_, index) => ({
    id: `5f16b8c1-9c31-4d46-a2aa-${String(index).padStart(12, '0')}`,
    slug: `admin-problem-${index}`,
    title: index === 0 ? summary.title : `样例题目 ${index}`,
    visibility: index % 2 === 1 ? 'PUBLIC' : 'PRIVATE',
    status: index % 2 === 1 ? 'ACTIVE' : 'ARCHIVED',
    difficulty: 'EASY',
    hasTestData: index !== 0,
    updatedAt: timestamp,
    publishedAt: index % 2 === 1 ? timestamp : null,
    rowVersion: 0,
  }));
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
        username: 'root-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        rowVersion: 0,
      },
    }),
  );
  let releaseArchived = () => {};
  const archivedResponse = new Promise<void>((resolve) => {
    releaseArchived = resolve;
  });
  await page.route('**/api/admin/problems?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const keyword = params.get('q') ?? '';
    const status = params.get('status');
    const visibility = params.get('visibility');
    const page = Number(params.get('page') ?? 1);
    const size = 20;
    if (status === 'ARCHIVED') await archivedResponse;
    const matches = problems.filter(
      (problem) =>
        (visibility === null || problem.visibility === visibility) &&
        (status === null || problem.status === status) &&
        (problem.title.includes(keyword) || problem.slug.includes(keyword)),
    );
    return success(
      route,
      { items: matches.slice((page - 1) * size, page * size) },
      {
        pagination: {
          kind: 'page',
          page,
          size,
          totalElements: matches.length,
          totalPages: Math.ceil(matches.length / size),
        },
      },
    );
  });
  const lastArchived = problems[40]!;
  await page.route(`**/api/admin/problems/${lastArchived.id}`, (route) =>
    success(route, {
      ...lastArchived,
      codeMode: 'ACM',
      statementMarkdown: '题目正文',
      inputDescriptionMarkdown: '',
      outputDescriptionMarkdown: '',
      constraintsMarkdown: null,
      hintMarkdown: null,
      tags: [],
      samples: [],
      allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: 'int main() {}' }],
      testData: null,
      createdAt: timestamp,
    } satisfies AdminProblem),
  );
  await page.route(`**/api/admin/problems/${lastArchived.id}/publish-check`, (route) =>
    success(route, { ready: false, languages: [], checks: [] }),
  );

  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/admin/problems?page=1&q=&status=ALL');
  const list = page.getByRole('region', { name: '题目', exact: true });
  const table = list.getByRole('table', { name: '题目' });
  const problemLink = list.getByRole('link', { name: summary.title, exact: true });
  const row = table.getByRole('row').filter({
    has: page.getByRole('link', { name: summary.title, exact: true }),
  });
  const filter = page.getByRole('button', { name: /题目状态$/ });
  const search = page.getByRole('searchbox', { name: '搜索题目' });
  await expect(problemLink).toBeVisible();
  await expect(problemLink).toHaveAttribute('href', `/admin/problems/${problems[0]!.id}`);
  const firstPage = problems.slice(0, 20);
  const exports = table.getByRole('link', { name: /^导出「/ });
  await expect(exports).toHaveCount(firstPage.length);
  expect(
    await exports.evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
  ).toEqual(firstPage.map((problem) => `/api/admin/problems/${problem.id}/package`));
  await expect(table.getByRole('link', { name: /^(样例题目|两数之和)/ })).toHaveText(
    firstPage.map((problem) => problem.title),
  );
  await expect(
    row.getByText('没有测试数据', { exact: true }).filter({ visible: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('共 42 道题', { exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: '操作' })).toBeVisible();
  await expect(table.getByRole('link', { name: '公开设置 · 样例题目 1', exact: true })).toHaveCSS(
    'opacity',
    '1',
  );
  expect(
    await page.getByRole('main').evaluate((main) => {
      return Math.max(
        document.documentElement.scrollWidth - innerWidth,
        main.scrollWidth - main.clientWidth,
      );
    }),
  ).toBeLessThanOrEqual(1);

  await problemLink.focus();
  await page.keyboard.press('Tab');
  const firstExport = row.getByRole('link', { name: `导出「${summary.title}」的题包` });
  await expect(firstExport).toBeFocused();
  await expect(firstExport.locator('..')).toHaveCSS('opacity', '1');
  await expect(firstExport).toHaveCSS('opacity', '1');
  await expect(firstExport).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Shift+Tab');
  await expect(problemLink).toBeFocused();
  await page.keyboard.press('End');
  await expect(list.getByRole('link', { name: '样例题目 19', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(problemLink).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('link', { name: '样例题目 1', exact: true })).toBeFocused();

  await page.route('**/api/admin/problems/*/publish-check', (route) =>
    success(route, {
      ready: false,
      checks: [{ code: 'CALIBRATION', passed: false, message: '尚未设置运行限制。' }],
    }),
  );
  const checkedRow = table.getByRole('row').filter({
    has: page.getByRole('link', { name: '样例题目 1', exact: true }),
  });
  const checkedProgress = checkedRow.getByRole('button', {
    name: '检查进度 · 样例题目 1',
    exact: true,
  });
  await checkedProgress.click();
  await expect(checkedRow.getByRole('status')).toHaveText('限制待检查');
  await expect(checkedProgress).toBeVisible();
  await expect(checkedProgress).toHaveAccessibleDescription(/^检查于 /);
  await expect(
    table.getByRole('link', { name: '设置限制 · 样例题目 1', exact: true }),
  ).toHaveAttribute('href', /panel=calibration/);
  const visibilityFilter = page.getByRole('button', { name: /题目可见性$/ });
  await visibilityFilter.click();
  await page.getByRole('option', { name: '私有' }).click();
  await expect(page.getByText('共 21 道题', { exact: true })).toBeVisible();
  await expect(list.getByRole('link', { name: '样例题目 1', exact: true })).toHaveCount(0);
  await visibilityFilter.click();
  await page.getByRole('option', { name: '全部可见性' }).click();
  await expect(page.getByText('共 42 道题', { exact: true })).toBeVisible();
  const archived = page.getByRole('option', { name: '已归档', exact: true });
  await search.fill('待应用关键词');
  await filter.press('Enter');
  await archived.press('Enter');
  await expect(filter).toContainText('已归档');
  await expect(filter).toBeFocused();
  await expect(search).toHaveValue('待应用关键词');
  await expect(page.getByRole('status').filter({ hasText: '正在加载题目…' })).toHaveCount(1);
  await expect(list).toHaveAttribute('aria-busy', 'true');
  await expect(table.locator('tbody')).toHaveAttribute('inert', '');
  await expect(table.getByText(summary.title, { exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: '题目' })).toBeVisible();
  await expect(page.getByRole('button', { name: '下一页', exact: true })).toBeDisabled();
  await expect(exports).toHaveCount(0);
  await expect(problemLink).toHaveCount(0);
  releaseArchived();
  await expect(page.getByText('共 21 道题', { exact: true })).toBeVisible();
  await expect(problemLink).toBeVisible();
  await expect(filter).toBeFocused();
  await expect(page.getByRole('button', { name: '下一页', exact: true })).toBeEnabled();

  const searchRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/admin/problems' && url.searchParams.has('q');
  });
  await search.fill('  不存在的题目  ');
  const submit = page.getByRole('button', { name: '搜索', exact: true });
  await expect(submit).toBeInViewport();
  await submit.click();
  const submitted = new URL((await searchRequest).url()).searchParams;
  expect(submitted.get('q')).toBe('不存在的题目');
  expect(submitted.get('status')).toBe('ARCHIVED');
  expect(submitted.get('page')).toBe('1');
  await expect(page.getByText('没有符合条件的题目')).toBeVisible();

  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page).toHaveURL(
    (url) =>
      (url.searchParams.get('status') ?? 'ALL') === 'ALL' &&
      (url.searchParams.get('page') ?? '1') === '1' &&
      (url.searchParams.get('q') ?? '') === '',
  );
  await expect(search).toHaveValue('');
  await expect(filter).toContainText('全部状态');
  await expect(problemLink).toBeVisible();
  await filter.click();
  await archived.click();
  await expect(filter).toContainText('已归档');
  await search.fill('admin-problem-');
  await submit.click();
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === 'admin-problem-');
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  const lastLink = list.getByRole('link', { name: lastArchived.title, exact: true });
  await lastLink.press('Enter');
  await expect(page).toHaveURL(
    (url) => url.pathname.endsWith(lastArchived.id) && url.searchParams.has('list'),
  );
  await page.goBack();
  await expect(lastLink).toBeVisible();
  const lastRow = table.getByRole('row').filter({
    has: page.getByRole('link', { name: lastArchived.title, exact: true }),
  });
  await lastRow
    .getByRole('cell')
    .first()
    .click({ position: { x: 2, y: 2 } });
  await expect(page).toHaveURL((url) => url.pathname.endsWith(lastArchived.id));
  await page.reload();
  await page.setViewportSize({ width: 1024, height: 720 });
  await expect(page.getByRole('textbox', { name: '题目标题' })).toHaveValue(lastArchived.title);
  await page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题目', exact: true })
    .click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('page') === '2' &&
      url.searchParams.get('q') === 'admin-problem-' &&
      url.searchParams.get('status') === 'ARCHIVED',
  );
  await expect(lastLink).toBeInViewport();
  await expect(lastLink).toBeFocused();
});

test('@core an admin creates a problem and restores the complete workbench', async ({ page }) => {
  await noCalibration(page);
  let adminListRequestUrl: string | undefined;
  const initialReads: string[] = [];
  let savedTitle: string | undefined;
  let savedStatement: string | undefined;
  let saveRequestCount = 0;
  let releaseFirstSave: () => void = () => {};
  const firstSaveResponse = new Promise<void>((resolve) => {
    releaseFirstSave = resolve;
  });
  const timestamp = '2026-08-30T01:00:00Z';
  const uploadedTestData = {
    digest: 'a'.repeat(64),
    testcaseCount: 1,
    totalBytes: 8,
    updatedAt: timestamp,
    manifest: {
      testcaseCount: 1,
      totalBytes: 8,
      files: [
        { name: '01.in', sizeBytes: 6, sha256: 'b'.repeat(64) },
        { name: '01.out', sizeBytes: 2, sha256: 'c'.repeat(64) },
      ],
    },
  };
  let problem: AdminProblem = {
    id: problemId,
    slug: 'two-sum',
    visibility: 'PRIVATE',
    status: 'ACTIVE',
    codeMode: 'ACM',
    title: '两数之和',
    statementMarkdown: '# 题意',
    inputDescriptionMarkdown: '',
    outputDescriptionMarkdown: '',
    constraintsMarkdown: null,
    hintMarkdown: null,
    difficulty: 'UNRATED',
    tags: ['数组'],
    samples: [],
    allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: 'int main() {}' }],
    testData: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    publishedAt: null,
    rowVersion: 0,
  };
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
        username: 'root-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        rowVersion: 0,
      },
    }),
  );
  await page.route('**/api/auth/csrf', (route) =>
    success(route, { token: 'csrf-token-that-is-long-enough', headerName: 'X-CSRF-Token' }),
  );
  await page.route('**/api/admin/problems?**', (route) => {
    adminListRequestUrl = route.request().url();
    return success(
      route,
      { items: [] },
      { pagination: { kind: 'page', page: 1, size: 20, totalElements: 0, totalPages: 0 } },
    );
  });
  await page.route('**/api/admin/problems', (route) =>
    route.fulfill({
      status: 201,
      contentType: 'application/json',
      headers: {
        Location: `/api/admin/problems/${problemId}`,
        'X-Request-Id': requestId,
      },
      body: JSON.stringify({ data: problem, meta: { requestId } }),
    }),
  );
  await page.route(`**/api/admin/problems/${problemId}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as {
        title: string;
        statementMarkdown: string;
        difficulty: AdminProblem['difficulty'];
        tags: string[];
      };
      savedTitle = body.title;
      savedStatement = body.statementMarkdown;
      // ACM 题目没有驱动代码，保存时不能带这个字段。
      expect(body).not.toHaveProperty('judgeTemplate');
      saveRequestCount += 1;
      if (saveRequestCount === 1) await firstSaveResponse;
      // 与服务端一致：保存后返回整道题的最新内容。
      problem = {
        ...problem,
        title: body.title,
        statementMarkdown: body.statementMarkdown,
        difficulty: body.difficulty,
        tags: body.tags,
        rowVersion: problem.rowVersion + 1,
      };
    }
    await success(route, problem);
  });
  await page.route(`**/api/admin/problems/${problemId}/test-data`, (route) => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().postData()).toContain('filename="data.zip"');
    expect(route.request().headers()['x-test-data-base']).toBe('NONE');
    expect(route.request().headers()['x-reuse-limits']).toBeUndefined();
    problem = { ...problem, testData: uploadedTestData };
    return success(route, uploadedTestData);
  });
  await page.route(`**/api/admin/problems/${problemId}/publish-check`, (route) => {
    const languageChecks = problem.testData
      ? [
          { code: 'LANGUAGE', passed: true, message: '语言配置有效。' },
          { code: 'ONLINE_JUDGE_NODE', passed: true, message: '在线判题节点可用。' },
          { code: 'CALIBRATION', passed: false, message: '尚未设置运行限制。' },
        ]
      : Object.values(publishChecksWaitingForData);
    return success(route, {
      ready: false,
      languages: [{ languageId: 'cpp', ready: false, checks: languageChecks }],
      checks: [
        { code: 'CONTENT', passed: false, message: '标题、题面、输入或输出说明不完整。' },
        { code: 'SAMPLES', passed: false, message: '至少需要一个样例。' },
        {
          code: 'TEST_DATA',
          passed: problem.testData !== null,
          message: problem.testData ? '测试数据就绪。' : '还没有上传测试数据。',
        },
        ...languageChecks,
      ],
    });
  });

  await page.route('**/api/admin/languages', (route) =>
    success(route, { items: platformLanguages }),
  );
  await page.goto('/admin/problems?page=1&q=&status=ALL');
  await expect(page.getByRole('heading', { name: '题目管理' })).toBeVisible();
  await expect.poll(() => adminListRequestUrl).toBeTruthy();
  const adminListUrl = new URL(adminListRequestUrl!);
  expect(adminListUrl.searchParams.get('q')).toBeNull();
  expect(adminListUrl.searchParams.get('status')).toBeNull();
  expect(adminListUrl.searchParams.get('page')).toBe('1');
  expect(adminListUrl.searchParams.get('size')).toBe('20');
  const originList = new URLSearchParams({ page: '1', q: '待归档', status: 'ARCHIVED' });
  await page.route('**/api/admin/languages', (route) => success(route, { items: 'unavailable' }), {
    times: 1,
  });
  await page.goto(`/admin/problems?${originList}`);
  await page.getByRole('button', { name: '新建题目' }).click();
  await expect(page.getByRole('dialog', { name: '新建题目' })).toBeVisible();
  await page.getByLabel('题目标题').fill('两数之和');
  await page.getByLabel('题目标识').fill('two-sum');
  await expect(page.getByRole('alert')).toHaveText('语言目录加载失败。');
  await expect(page.getByRole('button', { name: '创建题目', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '重新加载语言' }).click();
  await expect(page.getByRole('button', { name: /初始语言\*?$/ })).toBeEnabled();
  await expect(page.getByLabel('题目标识')).toHaveValue('two-sum');
  await expect(page.getByRole('button', { name: /初始难度$/ })).toHaveCount(0);
  let createdLanguageId: string | undefined;
  page.on('request', (request) => {
    if (
      request.method() === 'GET' &&
      ['/api/admin/problems', `/api/admin/problems/${problemId}`].includes(
        new URL(request.url()).pathname,
      )
    ) {
      initialReads.push(new URL(request.url()).pathname);
    }
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/admin/problems') {
      expect(request.postDataJSON()).toMatchObject({ difficulty: 'UNRATED', slug: 'two-sum' });
      createdLanguageId = (request.postDataJSON() as { languageId?: string }).languageId;
    }
  });
  // 初始语言由管理员明确选择。
  await page.getByRole('button', { name: '创建题目' }).click();
  await expect(page.getByRole('alert')).toHaveText('请选择题目语言。');
  await expect(page.getByRole('button', { name: /初始语言\*?$/ })).toBeFocused();
  await page.getByRole('button', { name: /初始语言\*?$/ }).click();
  await page.getByRole('option', { name: 'C++', exact: true }).click();
  await page.getByRole('button', { name: '创建题目' }).click();

  await expect(page).toHaveURL(new RegExp(`/admin/problems/${problemId}(?:\\?.*)?$`));
  await expect(page).toHaveURL((url) => url.searchParams.has('list'));
  expect(createdLanguageId).toBe('cpp');
  // 基础信息默认显示题面和样例，语言配置通过单独的入口进入。
  await expect(page.getByRole('textbox', { name: '题目正文' })).toBeVisible();
  expect(initialReads).toEqual([]);
  await expect(page.getByRole('region', { name: '样例' })).toBeVisible();
  await expect(page.getByText('自动保存', { exact: true })).toBeVisible();
  for (const name of ['输入说明', '输出说明']) {
    const editor = page.getByRole('textbox', { name, exact: true });
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('aria-required', 'true');
    await expect(editor.locator('[data-placeholder]:not([data-placeholder=""])')).toHaveCount(0);
  }
  for (const name of ['数据范围', '提示']) {
    await expect(page.getByRole('textbox', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '添加' + name })).toBeVisible();
  }
  await page.getByRole('textbox', { name: '输出说明' }).press('ControlOrMeta+Enter');
  await expect(page.getByRole('button', { name: '添加样例' })).toBeFocused();
  const workbenchNav = page.getByRole('navigation', { name: '工作台分区' });
  const statementShortcut = workbenchNav.getByRole('button', { name: '题面', exact: true });
  const sampleShortcut = page.getByRole('button', { name: '样例', exact: true });
  const languageShortcut = workbenchNav.getByRole('button', { name: '程序配置', exact: true });
  const readinessShortcut = workbenchNav.getByRole('button', { name: '测试数据', exact: true });
  await expect(
    workbenchNav.getByRole('toolbar', { name: '出题步骤' }).getByRole('button'),
  ).toHaveCount(3);
  await expect(statementShortcut).toBeInViewport();
  await expect(statementShortcut).toHaveAttribute('aria-current', 'location');
  await expect(statementShortcut).toHaveAccessibleName('题面');
  await expect(statementShortcut).toHaveAccessibleDescription('缺 3 项 · 输入说明、输出说明、样例');
  await expect(statementShortcut).toHaveAttribute(
    'title',
    '题面 · 缺 3 项 · 输入说明、输出说明、样例',
  );
  await expect(sampleShortcut).toHaveAccessibleDescription('未添加');
  await expect(readinessShortcut).toHaveAccessibleDescription('待准备');
  await languageShortcut.press('Enter');
  const languageSection = page.getByRole('region', { name: '题目语言配置', exact: true });
  await expect(languageSection).toBeFocused();
  await expect(languageShortcut).toHaveAttribute('aria-current', 'location');
  await expect(statementShortcut).not.toHaveAttribute('aria-current', 'location');
  await readinessShortcut.press('Enter');
  const testData = page.getByRole('region', { name: '测试数据', exact: true });
  await expect(testData).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(readinessShortcut).toHaveAttribute('aria-current', 'location');
  await expect(languageShortcut).not.toHaveAttribute('aria-current', 'location');
  await page.keyboard.press('Escape');
  await expect(testData).toBeVisible();
  const reviewShortcut = page.getByRole('button', { name: /^(公开检查|返回公开检查|返回编辑)$/ });
  await reviewShortcut.press('Enter');
  const checks = page.getByRole('region', { name: '检查与公开', exact: true });
  await expect(reviewShortcut).toHaveAttribute('aria-current', 'location');
  await expect(testData).toBeHidden();
  await checks.getByRole('button', { name: '填写输入说明', exact: true }).press('Enter');
  await expect(page.getByRole('textbox', { name: '输入说明', exact: true })).toBeFocused();
  await expect(statementShortcut).toHaveAttribute('aria-current', 'location');
  await sampleShortcut.press('Enter');
  await expect(page.getByRole('button', { name: '添加样例', exact: true })).toBeFocused();
  await expect(statementShortcut).toHaveAttribute('aria-current', 'location');
  await page.getByRole('textbox', { name: '题目标题' }).click();
  await expect(statementShortcut).toHaveAttribute('aria-current', 'location');
  await statementShortcut.click();
  const gaps = page.getByRole('menu', { name: /题面/ });
  await expect(gaps.getByRole('menuitem')).toHaveText(['输入说明', '输出说明', '样例']);
  await gaps.getByRole('menuitem', { name: '输出说明' }).click();
  await expect(page.getByRole('textbox', { name: '输出说明', exact: true })).toBeFocused();

  // 私有题目自动保存；保存进行中继续编辑，等这次完成后接着保存最新内容，不丢输入。
  const title = page.getByLabel('题目标题');
  await title.focus();
  await title.dispatchEvent('compositionstart');
  await title.fill('两数之和（geng）');
  await title.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(title).toBeFocused();
  await page.waitForTimeout(1000);
  expect(saveRequestCount).toBe(0);
  await title.fill('两数之和（已更新）');
  await title.dispatchEvent('compositionend');
  await expect.poll(() => savedTitle).toBe('两数之和（已更新）');
  await expect(page.getByText('正在保存…')).toBeVisible();
  await page.getByLabel('题目标题').fill('两数之和（保存期间继续编辑）');
  releaseFirstSave();
  await expect(page.getByLabel('题目标题')).toHaveValue('两数之和（保存期间继续编辑）');
  await expect.poll(() => savedTitle).toBe('两数之和（保存期间继续编辑）');
  await expect(page.getByText(/^已保存/)).toBeVisible();

  // 题面是所见即所得的 Markdown：输入 ## 即成标题，保存的仍是 Markdown 原文。
  const statementEditor = page.getByRole('textbox', { name: '题目正文' });
  await page.getByRole('button', { name: '添加提示' }).press('Enter');
  await page.getByRole('button', { name: '收起提示' }).press('Enter');
  await expect(page.getByRole('button', { name: '添加提示' })).toBeFocused();
  for (const name of ['数据范围', '提示']) {
    await page.getByRole('button', { name: '添加' + name }).press('Enter');
    const editor = page.getByRole('textbox', { name, exact: true });
    await expect(editor).toBeFocused();
    await expect(editor).not.toHaveAttribute('aria-required');
  }
  await title.press('Enter');
  await expect(statementEditor).toBeFocused();
  for (const name of ['输入说明', '输出说明', '数据范围']) {
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.getByRole('textbox', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.getByRole('button', { name: '添加样例' })).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.getByRole('textbox', { name: '提示' })).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Shift+Enter');
  await expect(page.getByRole('button', { name: '添加样例' })).toBeFocused();
  // 折叠选区到原题面的末尾，避免依赖点击坐标和各平台对 End 键的解释。
  await statementEditor.press('ControlOrMeta+a');
  await statementEditor.press('ArrowRight');
  await statementEditor.press('Enter');
  await page.keyboard.type('## 补充说明');
  await page.keyboard.press('Enter');
  await page.keyboard.type('补充中文段落');
  await expect(statementEditor.getByRole('heading', { name: '补充说明' })).toBeVisible();
  await expect.poll(() => savedStatement).toContain('## 补充说明\n\n补充中文段落');
  await expect(page.locator('.monaco-editor')).toHaveCount(0);

  // 自动保存不改写正在编辑的内容：服务端返回的题目（这里不回写提示）不会冲掉输入，光标也不回跳。
  await page.getByRole('textbox', { name: '提示' }).click();
  await expect(page.getByRole('textbox', { name: '提示' })).toBeFocused();
  await page.keyboard.type('第一行');
  await page.keyboard.press('Enter');
  const savesBeforePause = saveRequestCount;
  await expect.poll(() => saveRequestCount).toBeGreaterThan(savesBeforePause);
  await expect(page.getByText(/^已保存/)).toBeVisible();
  await page.keyboard.type('第二行');
  await expect(page.getByRole('textbox', { name: '提示' }).locator('p')).toHaveText([
    '第一行',
    '第二行',
  ]);

  const savesBeforeClear = saveRequestCount;
  await page.getByLabel('题目标题').fill('');
  await expect(page.getByText('标题不能为空，填写之前修改不会保存。')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(saveRequestCount).toBe(savesBeforeClear);
  await page.getByLabel('题目标题').fill('两数之和');
  await expect.poll(() => savedTitle).toBe('两数之和');

  // 属性在右栏原地修改：难度是点开即选的菜单。
  await page.getByRole('button', { name: '难度：未评级' }).click();
  await page.getByRole('menuitem', { name: '中等' }).click();
  await expect(page.getByRole('button', { name: '难度：中等' })).toBeVisible();

  // 从公开检查切入缺项对应的分区，处理完后仍可回到原检查。
  await reviewShortcut.click();
  await expect(checks.getByRole('heading', { name: /^(待处理|待检查)$/ })).toHaveText([
    '待处理',
    '待检查',
  ]);
  await expect(checks.getByRole('button', { name: '打开语言配置' })).toHaveCount(0);
  await expect(checks.getByRole('button', { name: '设置运行限制' })).toHaveCount(0);
  await checks.getByRole('button', { name: '管理测试数据' }).click();
  await expect(page).toHaveURL(/panel=test-data/);
  await testData.getByRole('button', { name: 'ZIP 导入', exact: true }).click();
  const dropZone = testData.getByRole('region', { name: 'ZIP 拖放区' });
  await expect(dropZone.getByRole('button', { name: '选择 ZIP', exact: true })).toBeEnabled();
  await expect(dropZone.getByText('01.in', { exact: true })).toBeVisible();
  await expect(dropZone.getByText('01.out', { exact: true })).toBeVisible();
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['PK'], 'data.zip', { type: 'application/zip' }));
    return transfer;
  });
  await dropZone.dispatchEvent('dragover', { dataTransfer });
  await dropZone.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
  await expect(testData.getByText('当前测试数据', { exact: true })).toBeVisible();
  await expect(testData.getByText('再次导入 ZIP')).toBeVisible();
  await expect(dropZone).toBeHidden();
  await expect(testData.getByRole('button', { name: '查看测试点' })).toBeVisible();
  await expect(testData.getByRole('button', { name: '设置运行限制' })).toBeVisible();
  await page.getByRole('button', { name: '返回公开检查', exact: true }).press('Enter');
  await expect(checks).toBeVisible();
  await expect(page).toHaveURL(/panel=publish/);
  await expect(page).toHaveURL((url) => url.searchParams.has('list'));
  await checks.getByRole('button', { name: '设置运行限制', exact: true }).press('Enter');
  const calibration = page.getByRole('region', { name: '运行限制', exact: true });
  await expect(checks).toBeHidden();
  await expect(calibration.getByRole('button', { name: /基准语言$/ })).toContainText('C++');
  await expect(workbenchNav).toBeInViewport();
  await expect(page).toHaveURL(/panel=calibration/);
  await page.getByRole('button', { name: '返回公开检查', exact: true }).press('Enter');
  await expect(calibration).toBeHidden();
  await expect(checks).toBeVisible();
  await expect(page).toHaveURL(/panel=publish/);
  await expect(page).toHaveURL((url) => url.searchParams.has('list'));
  const shortcuts = page.getByRole('dialog', { name: '工作台快捷键', exact: true });
  await reviewShortcut.press('Alt+Slash');
  await expect(shortcuts.getByRole('heading')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(checks).toBeVisible();
  await expect(reviewShortcut).toBeFocused();

  await page.setViewportSize({ width: 320, height: 720 });
  await statementShortcut.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(reviewShortcut).toBeInViewport();
  await expect(workbenchNav.getByRole('button', { name: '运行限制' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(readinessShortcut).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(statementShortcut).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(readinessShortcut).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(languageShortcut).toBeFocused();
  await page.keyboard.press('Alt+Slash');
  await expect(shortcuts.getByRole('heading')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(shortcuts).toBeHidden();
  await expect(languageShortcut).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(languageSection).toBeFocused();
  await statementShortcut.press('Enter');
  await sampleShortcut.press('Enter');
  await expect(page.getByRole('button', { name: '添加样例', exact: true })).toBeFocused();
  await expect(workbenchNav).toBeInViewport();
  await statementShortcut.press('Enter');
  await page.getByRole('menuitem', { name: '输入说明', exact: true }).press('Enter');
  await expect(page.getByRole('textbox', { name: '输入说明', exact: true })).toBeFocused();
  await page.keyboard.press('Alt+Slash');
  await expect(shortcuts).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '题目正文' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1024, height: 720 });
  await page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题目', exact: true })
    .click();
  await expect(page.getByRole('searchbox', { name: '搜索题目' })).toHaveValue('待归档');
  await expect(page.getByRole('button', { name: /题目状态$/ })).toContainText('已归档');
});

for (const width of [320, 640]) {
  test(`publish checks locate missing sections and empty samples by keyboard at ${width}px`, async ({
    page,
  }) => {
    await checkMissingSections(page, width);
  });
}

async function checkMissingSections(page: Page, width: number) {
  const timestamp = '2026-12-02T01:00:00Z';
  let problem: AdminProblem = {
    id: problemId,
    slug: 'entry-checks',
    visibility: 'PRIVATE',
    status: 'ACTIVE',
    codeMode: 'ACM',
    title: 'A + B',
    statementMarkdown: '',
    inputDescriptionMarkdown: '',
    outputDescriptionMarkdown: '输出计算结果。',
    constraintsMarkdown: null,
    hintMarkdown: null,
    difficulty: 'EASY',
    tags: [],
    samples: [
      { ordinal: 1, input: '', output: '', explanationMarkdown: null },
      { ordinal: 2, input: '', output: '0', explanationMarkdown: null },
      { ordinal: 3, input: ' \n', output: '', explanationMarkdown: null },
    ],
    allowedLanguages: [{ id: 'c', displayName: 'C', starterCode: 'int main() {}' }],
    testData: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    publishedAt: null,
    rowVersion: 0,
  };
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
        username: 'root-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        rowVersion: 0,
      },
    }),
  );
  await page.route('**/api/auth/csrf', (route) =>
    success(route, { token: 'csrf-token-that-is-long-enough', headerName: 'X-CSRF-Token' }),
  );
  await page.route(`**/api/admin/problems/${problemId}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Pick<
        AdminProblem,
        'statementMarkdown' | 'inputDescriptionMarkdown' | 'samples'
      >;
      problem = { ...problem, ...body, rowVersion: problem.rowVersion + 1 };
    }
    await success(route, problem);
  });
  await page.route(`**/api/admin/problems/${problemId}/authoring/jobs*`, (route) =>
    success(route, { items: [] }),
  );
  await page.route(`**/api/admin/problems/${problemId}/publish-check`, (route) => {
    const contentPassed = Boolean(problem.statementMarkdown && problem.inputDescriptionMarkdown);
    const samplesPassed = problem.samples.every(
      (sample) => sample.input !== '' || sample.output !== '',
    );
    return success(route, {
      ready: false,
      checks: [
        {
          code: 'CONTENT',
          passed: contentPassed,
          message: contentPassed ? '题面必填章节完整。' : '标题、题面、输入或输出说明不完整。',
        },
        {
          code: 'SAMPLES',
          passed: samplesPassed,
          message: samplesPassed ? '已有样例。' : '有样例的输入和输出均为空。',
        },
        { code: 'TEST_DATA', passed: false, message: '还没有上传测试数据。' },
        ...Object.values(publishChecksWaitingForData),
      ],
      languages: [
        { languageId: 'c', ready: false, checks: Object.values(publishChecksWaitingForData) },
      ],
    });
  });

  await page.setViewportSize({ width, height: 800 });
  await page.goto(`/admin/problems/${problemId}`);
  const openChecks = page.getByRole('button', { name: /^(返回)?公开检查$/ });
  const checks = page.getByRole('region', { name: '检查与公开', exact: true });
  const fillStatement = checks.getByRole('button', { name: '填写题目正文', exact: true });
  const fillInput = checks.getByRole('button', { name: '填写输入说明', exact: true });
  const editSample = checks.getByRole('button', { name: '编辑样例 1', exact: true });
  // Locator.press 会替用户聚焦目标。实际走 Tab 顺序，确保从编辑器也能回到检查入口。
  async function activate(target: Locator, direction: 'Tab' | 'Shift+Tab' = 'Tab') {
    await expect(target).toBeEnabled();
    for (let i = 0; i < 30; i++) {
      if (await target.evaluate((element) => document.activeElement === element)) break;
      await page.keyboard.press(direction);
    }
    await expect(target).toBeFocused();
    await page.keyboard.press('Enter');
  }
  await expect(openChecks).toHaveAccessibleDescription(/0 \/ 6/);
  await activate(openChecks, 'Shift+Tab');
  await expect(fillStatement).toBeVisible();
  await expect(fillInput).toBeVisible();
  await expect(checks.getByRole('button', { name: /^填写/ })).toHaveCount(2);
  await expect(checks.getByRole('button', { name: /^编辑样例/ })).toHaveCount(1);
  const waiting = checks.getByRole('region', { name: '待检查', exact: true });
  await expect(waiting).toContainText('C、判题节点、运行限制');
  await expect(waiting.getByText('测试数据就绪后检查', { exact: true })).toHaveCount(1);
  await expect(checks.getByRole('button', { name: '公开题目', exact: true })).toBeDisabled();

  await activate(fillStatement);
  const statement = page.getByRole('textbox', { name: '题目正文', exact: true });
  await expect(statement).toBeFocused();
  const heading = page.getByRole('heading', { name: '题目正文', exact: true });
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(heading).toHaveCSS('opacity', '1');
  const missingMarker = heading.getByText('*');
  await expect(missingMarker).toBeVisible();
  await page.keyboard.insertText('计算 A + B。');
  await expect(missingMarker).toBeHidden();
  await expect.poll(() => problem.statementMarkdown).toBe('计算 A + B。');

  await activate(openChecks, 'Shift+Tab');
  await expect(checks).toBeVisible();
  await expect(fillStatement).toHaveCount(0);
  await activate(fillInput);
  const input = page.getByRole('textbox', { name: '输入说明', exact: true });
  await expect(input).toBeFocused();
  await page.keyboard.insertText('可输入两个整数。');
  await expect(openChecks).toHaveAccessibleDescription(/1 \/ 6/);

  const nav = page.getByRole('navigation', { name: '工作台分区' });
  const basics = nav.getByRole('button', { name: '题面', exact: true });
  const samplesTask = page.getByRole('button', { name: '样例', exact: true });
  const firstSample = page.getByRole('region', { name: '样例 1', exact: true });
  const sampleInput = firstSample.getByRole('textbox', { name: '样例 1输入', exact: true });
  await expect(samplesTask).toHaveAccessibleDescription('待填写');
  await expect(basics).toHaveAttribute('title', /样例 1/);
  await expect(basics).toHaveAccessibleDescription('缺 1 项 · 样例 1');
  await expect(basics).toHaveAttribute('aria-current', 'location');
  await basics.press('Enter');
  await expect(sampleInput).toBeFocused();
  await samplesTask.press('Enter');
  await expect(sampleInput).toBeFocused();
  await activate(openChecks, 'Shift+Tab');
  await expect(checks).toBeVisible();
  await expect(checks.getByRole('button', { name: /^填写/ })).toHaveCount(0);
  await activate(editSample);
  await expect(sampleInput).toBeFocused();
  await expect(firstSample.getByRole('checkbox')).toHaveCount(0);
  await expect(firstSample.getByText('请填写输入或输出，或删除这组样例。')).toBeVisible();
  await page.keyboard.insertText('7');
  await expect(basics).toHaveAccessibleDescription('已填写');
  await expect(openChecks).toHaveAccessibleDescription(/2 \/ 6/);
  expect(problem.samples.map(({ input, output }) => [input, output])).toEqual([
    ['7', ''],
    ['', '0'],
    [' \n', ''],
  ]);

  await activate(openChecks, 'Shift+Tab');
  await expect(checks).toBeVisible();
  await expect(editSample).toHaveCount(0);
  const preview = page.getByRole('button', { name: '预览题面', exact: true });
  await activate(preview, 'Shift+Tab');
  await expect(page.getByRole('dialog', { name: '题面预览' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toBeFocused();
  await activate(page.getByRole('button', { name: '返回编辑', exact: true }));
  await expect(sampleInput).toBeEditable();

  await page.reload();
  await expect(sampleInput).toContainText('7');
  const preparation = nav.getByRole('button', { name: '测试数据', exact: true });
  await expect(preparation).toHaveAccessibleDescription('待准备');
  await expect(preparation).toBeInViewport();
  await expect(page.getByRole('button', { name: '选择数据来源' })).toHaveCount(0);
  await preparation.press('Enter');
  await expect(page.getByRole('region', { name: '测试数据', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openChecks.press('Enter');
  await expect(checks).toBeVisible();
  await expect(editSample).toHaveCount(0);
  await expect(checks.getByRole('button', { name: '公开题目', exact: true })).toBeDisabled();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
}

test('@core an admin creates a core problem, writes its driver and moves to test data', async ({
  page,
}) => {
  const timestamp = '2026-10-18T01:00:00Z';
  let createdCodeMode: string | undefined;
  let savedDriver: string | undefined;
  let problem = {
    id: problemId,
    slug: 'core-add',
    visibility: 'PRIVATE',
    status: 'ACTIVE',
    codeMode: 'CORE',
    title: '两数相加',
    statementMarkdown: '实现 add。',
    inputDescriptionMarkdown: '两个整数。',
    outputDescriptionMarkdown: '它们的和。',
    constraintsMarkdown: null,
    hintMarkdown: null,
    difficulty: 'EASY',
    tags: [],
    samples: [],
    allowedLanguages: [
      {
        id: 'cpp',
        displayName: 'C++',
        starterCode: 'class Solution {};',
        judgeTemplate: null as string | null,
        solutionPrefix: '#include <bits/stdc++.h>\nusing namespace std;\n',
      },
    ],
    testData: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    publishedAt: null,
    rowVersion: 0,
  };
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
        username: 'root-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        rowVersion: 0,
      },
    }),
  );
  await page.route('**/api/auth/csrf', (route) =>
    success(route, { token: 'csrf-token-that-is-long-enough', headerName: 'X-CSRF-Token' }),
  );
  await page.route('**/api/admin/problems?**', (route) =>
    success(
      route,
      { items: [] },
      { pagination: { kind: 'page', page: 1, size: 20, totalElements: 0, totalPages: 0 } },
    ),
  );
  await page.route('**/api/admin/problems', (route) => {
    createdCodeMode = (route.request().postDataJSON() as { codeMode: string }).codeMode;
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      headers: { Location: `/api/admin/problems/${problemId}`, 'X-Request-Id': requestId },
      body: JSON.stringify({ data: problem, meta: { requestId } }),
    });
  });
  await page.route(`**/api/admin/problems/${problemId}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { judgeTemplate?: string };
      savedDriver = body.judgeTemplate;
      problem = {
        ...problem,
        allowedLanguages: [
          { ...problem.allowedLanguages[0]!, judgeTemplate: body.judgeTemplate ?? null },
        ],
        rowVersion: problem.rowVersion + 1,
      };
    }
    await success(route, problem);
  });
  await page.route(`**/api/admin/problems/${problemId}/languages`, async (route) => {
    const body = route.request().postDataJSON() as {
      allowedLanguages: { id: string; starterCode: string; judgeTemplate: string | null }[];
    };
    const input = body.allowedLanguages[0];
    if (!input) throw new Error('missing language input');
    savedDriver = input.judgeTemplate ?? undefined;
    problem = {
      ...problem,
      allowedLanguages: [{ ...problem.allowedLanguages[0]!, ...input }],
      rowVersion: problem.rowVersion + 1,
    };
    await success(route, problem);
  });
  await page.route(`**/api/admin/problems/${problemId}/publish-check`, (route) => {
    const languageCheck = problem.allowedLanguages[0]?.judgeTemplate
      ? publishChecksWaitingForData.language
      : { code: 'LANGUAGE', passed: false, message: '核心代码题需要填写驱动代码。' };
    return success(route, {
      ready: false,
      languages: [
        {
          languageId: 'cpp',
          ready: false,
          checks: [
            languageCheck,
            publishChecksWaitingForData.node,
            publishChecksWaitingForData.calibration,
          ],
        },
      ],
      checks: [
        { code: 'CONTENT', passed: true, message: '题面完整' },
        { code: 'SAMPLES', passed: false, message: '至少需要一个样例。' },
        languageCheck,
        { code: 'TEST_DATA', passed: false, message: '还没有上传测试数据。' },
        publishChecksWaitingForData.node,
        publishChecksWaitingForData.calibration,
      ],
    });
  });

  await page.route('**/api/admin/languages', (route) =>
    success(route, { items: platformLanguages }),
  );
  await page.goto('/admin/problems?page=1&q=&status=ALL');
  await page.getByRole('button', { name: '新建题目' }).click();
  const creation = page.getByRole('dialog', { name: '新建题目' });
  await creation.getByRole('button', { name: '创建题目' }).click();
  await expect(creation.getByLabel('题目标题')).toBeFocused();
  await expect(creation.getByText('请输入题目标题。')).toBeVisible();
  await expect(creation.getByText('请输入题目标识。')).toBeVisible();
  await expect(creation.getByText('请选择题目语言。')).toBeVisible();
  const invalidFields = creation.locator(
    '[data-slot="input"][data-invalid=true], [data-slot="input-group"][data-invalid=true], [data-slot="select"][data-invalid=true] [data-slot="select-trigger"]',
  );
  await expect(invalidFields).toHaveCount(3);
  const dangerOutline = await creation.evaluate((dialog) => {
    const sample = document.createElement('span');
    sample.style.color = 'var(--danger)';
    dialog.append(sample);
    const color = getComputedStyle(sample).color;
    sample.remove();
    return color;
  });
  for (const field of await invalidFields.all()) {
    await expect(field).toHaveCSS('outline-color', dangerOutline);
  }
  expect(createdCodeMode).toBeUndefined();
  await page.setViewportSize({ width: 320, height: 700 });
  await creation.getByLabel('题目标题').fill('两数相加');
  const slug = creation.getByLabel('题目标识');
  await expect(slug).toHaveValue(/^problem-[a-z0-9]+$/);
  await creation.getByRole('button', { name: '换一个标识' }).click();
  await expect(slug).toHaveValue(/^problem-[a-z0-9]+$/);
  const generated = await slug.inputValue();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '继续新建题目' }).click();
  await expect(creation.getByLabel('题目标题')).toHaveValue('两数相加');
  await expect(slug).toHaveValue(generated);
  await expect(creation.getByRole('button', { name: '创建题目' })).toBeInViewport();
  await slug.fill('core-');
  await expect(slug).not.toHaveAttribute('aria-invalid', 'true');
  await slug.press('Tab');
  await expect(slug).toHaveAttribute('aria-invalid', 'true');
  await slug.fill('core-add');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: /初始语言\*?$/ }).click();
  await page.getByRole('option', { name: 'C++', exact: true }).click();
  const mode = creation.getByRole('group', { name: /代码模式/ });
  await expect(mode.getByRole('radio', { name: /ACM/ })).toBeChecked();
  await mode.getByText('核心代码', { exact: true }).click();
  await expect(mode.getByRole('radio', { name: /核心代码/ })).toBeChecked();
  await page.getByRole('button', { name: '创建题目' }).click();
  await expect.poll(() => createdCodeMode).toBe('CORE');

  await expect(page).toHaveURL(new RegExp(`/admin/problems/${problemId}(?:\\?.*)?$`));
  const settings = page.getByRole('group', { name: '题目属性', exact: true });
  await expect(settings).toContainText('核心代码');
  const settingsLanguage = page
    .getByRole('navigation', { name: '工作台分区' })
    .getByRole('button', { name: '程序配置', exact: true });
  await expect(settingsLanguage).toBeInViewport();
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(settingsLanguage).toBeInViewport();
  await expect(settingsLanguage).toContainText('待补齐');
  const publishCheck = page.getByRole('button', { name: '公开检查', exact: true });
  await expect(publishCheck).toBeInViewport();
  await publishCheck.press('Enter');
  const checks = page.getByRole('region', { name: '检查与公开', exact: true });
  await expect(checks.getByRole('button', { name: '设置运行限制' })).toHaveCount(0);
  const languageChecks = checks.getByRole('list', { name: '各语言检查' });
  const driverCheck = languageChecks.getByText('核心代码题需要填写驱动代码。');
  await expect(driverCheck).toBeHidden();
  await languageChecks.getByText('C++ · 尚未就绪', { exact: true }).click();
  await expect(driverCheck).toBeVisible();
  await checks.getByRole('button', { name: '打开语言配置' }).press('Enter');
  await expect(checks).toHaveCount(0);
  const languageConfig = page.getByRole('region', { name: '题目语言配置' });
  await expect(languageConfig).toBeFocused();
  await expect(
    languageConfig.getByRole('tablist', { name: '程序文件', exact: true }),
  ).toBeInViewport();
  await expect(page).not.toHaveURL(/panel=publish/);
  await page.setViewportSize({ width: 1280, height: 720 });

  await test.step('edit the selected source in a modal and keep undo across closing and theme changes', async () => {
    const section = languageConfig.getByRole('region', { name: '起始代码', exact: true });
    const source = section.getByRole('textbox', { name: 'C++ 起始代码', exact: true });
    await expect(languageConfig.getByRole('tab')).toHaveText(['判题驱动', '起始代码', '标准程序']);
    await expect(languageConfig.getByRole('tab', { name: '判题驱动' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(section).toBeHidden();
    await languageConfig.getByRole('tab', { name: '起始代码' }).press('Enter');
    const expand = section.getByRole('button', { name: '放大编辑' });
    await expect(expand).toHaveText('');
    await expect(section.getByRole('button', { name: '自动换行' })).toHaveText('');
    await expect(section.getByRole('button', { name: '查找', exact: true })).toHaveCount(0);
    await expect(section.getByText('1', { exact: true })).toBeVisible();
    await source.press('Home');
    await source.press('Shift+End');
    await expect
      .poll(() => source.evaluate((node) => node.ownerDocument.getSelection()?.toString()))
      .toBe('class Solution {};');

    const initialHeight = await source.evaluate((editor) => editor.clientHeight);
    await expand.press('Enter');
    const editorModal = page.getByRole('dialog', { name: 'C++ 起始代码', exact: true });
    const expandedSource = editorModal.getByRole('textbox', {
      name: 'C++ 起始代码',
      exact: true,
    });
    await expect(editorModal.getByRole('heading', { name: 'C++ 起始代码' })).toBeInViewport();
    await expect(editorModal.getByRole('button', { name: '自动换行' })).toHaveText('');
    await expect(expandedSource).toHaveCSS('font-size', '14px');
    await expect(expandedSource).toHaveCSS('line-height', '24px');
    await expect(expandedSource).toBeFocused();
    await expect
      .poll(() => expandedSource.evaluate((editor) => editor.clientHeight))
      .toBeGreaterThan(initialHeight);

    await expect
      .poll(() => expandedSource.evaluate((node) => node.ownerDocument.getSelection()?.toString()))
      .toBe('class Solution {};');
    await page.keyboard.insertText('class Solution { int value; };');
    await expect(expandedSource).toHaveText('class Solution { int value; };');
    const modifier = await codeMirrorModifier(page);
    await expandedSource.press(`${modifier}+f`);
    await expect(editorModal.getByRole('textbox', { name: /查找内容|^Find$/ })).toHaveCount(0);
    await editorModal.getByRole('button', { name: '关闭编辑器' }).click();
    await expect(editorModal).toBeHidden();
    await expect(expand).toBeFocused();
    await expect(source).toHaveText('class Solution { int value; };');

    const previousScheme = await page.locator('html').getAttribute('data-color-scheme');
    await page.getByRole('button', { name: /^切换到/ }).click();
    await expect
      .poll(() => page.locator('html').getAttribute('data-color-scheme'))
      .not.toBe(previousScheme);
    await source.press(`${modifier}+z`);
    await expect(source).toHaveText('class Solution {};');
  });

  await languageConfig.getByRole('tab', { name: '判题驱动' }).press('Enter');
  const driverSection = page.getByRole('region', { name: '驱动代码' });
  await expect(driverSection).toBeVisible();
  // 前缀代码只读展示，写驱动代码时能看到用户文件里已有哪些库。
  const prefixSection = page.getByRole('region', { name: '前缀代码' });
  const prefixToggle = prefixSection.getByRole('button', { name: /前缀代码/ });
  const prefixCode = prefixSection.getByText(/#include <bits\/stdc\+\+\.h>/);
  await expect(prefixToggle).toHaveAttribute('aria-expanded', 'false');
  await prefixToggle.press('Enter');
  await expect(prefixToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(prefixCode).toBeVisible();
  await expect(prefixSection.getByRole('button')).toHaveCount(1);
  await expect(prefixSection.getByRole('textbox')).toHaveCount(0);
  await prefixToggle.press('Space');
  await expect(prefixCode).toBeHidden();

  // 驱动骨架仍需补全，没有测试数据时直接引导到准备数据。
  await driverSection.getByRole('button', { name: '填入骨架' }).click();
  await expect.poll(() => savedDriver).toContain('#include "solution.cpp"');
  await expect(driverSection.getByRole('button', { name: '填入骨架' })).toHaveCount(0);
  await expect(driverSection.getByRole('status')).toContainText('仅填入驱动骨架');
  await expect(driverSection.getByRole('button', { name: '设置运行限制' })).toHaveCount(0);
  await driverSection.getByRole('textbox', { name: 'C++ 驱动代码' }).fill('int main() {return 0;}');
  await expect.poll(() => savedDriver).toBe('int main() {return 0;}');
  await driverSection.getByRole('button', { name: '准备测试数据' }).click();
  await expect(page).toHaveURL(/panel=test-data/);
  await expect(page.getByRole('region', { name: '测试数据', exact: true })).toBeVisible();
});

test('a published problem keeps its manual save reachable without widening a 320px page', async ({
  page,
}) => {
  const timestamp = '2026-10-19T01:00:00Z';
  const firstSampleInput = ' 1\t2  \n\n';
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
        username: 'root-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        rowVersion: 0,
      },
    }),
  );
  await page.route(`**/api/admin/problems/${problemId}`, (route) =>
    success(route, {
      id: problemId,
      slug: 'published-sum',
      visibility: 'PUBLIC',
      status: 'ACTIVE',
      codeMode: 'ACM',
      title: '已公开的长题目标题：两个整数求和',
      statementMarkdown: '计算两数之和。',
      inputDescriptionMarkdown: '两个整数。',
      outputDescriptionMarkdown: '它们的和。',
      constraintsMarkdown: null,
      hintMarkdown: null,
      difficulty: 'EASY',
      tags: [],
      samples: [
        { ordinal: 1, input: firstSampleInput, output: '3', explanationMarkdown: null },
        { ordinal: 2, input: '4 5', output: '9', explanationMarkdown: null },
      ],
      allowedLanguages: [
        { id: 'cpp', displayName: 'C++', starterCode: 'int cppStarter;', judgeTemplate: null },
        { id: 'c', displayName: 'C', starterCode: 'int cStarter;', judgeTemplate: null },
      ],
      testData: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      publishedAt: timestamp,
      rowVersion: 3,
    }),
  );
  await page.route(`**/api/admin/problems/${problemId}/publish-check`, (route) =>
    success(route, { ready: true, checks: [] }),
  );

  // 已公开的题目不自动保存，顶栏多出"保存"：窄屏只留图标，名字仍可读、可点，页面不横向滚动。
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/admin/problems/${problemId}`);
  const save = page.getByRole('button', { name: '保存', exact: true });
  await expect(save).toBeVisible();
  await page.getByRole('button', { name: '更多操作' }).click();
  await expect(page.getByRole('menuitem', { name: '导出题包', exact: true })).toBeInViewport({
    ratio: 1,
  });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '更多操作' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  const box = await save.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(320);

  const modifier = await codeMirrorModifier(page);
  await test.step('copy literal sample text and undo with the sample after moving it', async () => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const firstSample = page.getByRole('region', { name: '样例 1', exact: true });
    const secondSample = page.getByRole('region', { name: '样例 2', exact: true });
    const firstInput = firstSample.getByRole('textbox', { name: '样例 1输入', exact: true });
    const expandInput = firstSample.getByRole('button', { name: '放大编辑' }).first();
    await expandInput.click();
    const sampleModal = page.getByRole('dialog', { name: '样例 1 · 输入', exact: true });
    const expandedInput = sampleModal.getByRole('textbox', { name: '样例 1输入', exact: true });
    await expect(sampleModal).toBeInViewport({ ratio: 1 });
    await expect(sampleModal.getByRole('heading', { name: '样例 1 · 输入' })).toBeInViewport();
    for (const name of ['显示空白字符', '复制输入', '关闭编辑器']) {
      await expect(sampleModal.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    }
    await expect
      .poll(async () => (await sampleModal.boundingBox())?.height ?? 0)
      .toBeGreaterThan(440);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await expandedInput.press(`${modifier}+Home`);
    await page.keyboard.type('(');
    await sampleModal.getByRole('button', { name: '关闭编辑器' }).click();
    await expect(sampleModal).toBeHidden();
    await expect(expandInput).toBeFocused();

    const whitespace = firstSample.getByRole('button', { name: '显示空白字符' }).first();
    await whitespace.click();
    await expect(whitespace).toHaveAttribute('aria-pressed', 'true');
    await firstSample.getByRole('button', { name: '复制输入' }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(`(${firstSampleInput}`);
    await firstSample.getByRole('button', { name: '复制输出' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('3');

    await firstSample.getByRole('button', { name: '下移样例 1' }).click();
    await expect(firstInput).toHaveText('4 5');
    const movedInput = secondSample.getByRole('textbox', { name: '样例 2输入', exact: true });
    await expect(movedInput).toContainText('(');
    await movedInput.press(`${modifier}+z`);
    await secondSample.getByRole('button', { name: '复制输入' }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(firstSampleInput);
    await expect(firstInput).toHaveText('4 5');
  });

  await test.step('keep undo from modifying a different language', async () => {
    await page.getByRole('button', { name: '程序配置', exact: true }).click();
    const cppSource = page.getByRole('textbox', { name: 'C++ 起始代码', exact: true });
    await cppSource.press('End');
    await page.keyboard.insertText(' // draft');
    await expect(cppSource).toHaveText('int cppStarter; // draft');

    const languages = page.getByRole('region', { name: '题目语言配置', exact: true });
    await languages.getByRole('button', { name: '编辑 C', exact: true }).click();
    const cSource = page.getByRole('textbox', { name: 'C 起始代码', exact: true });
    await cSource.press(`${modifier}+z`);
    await expect(cSource).toHaveText('int cStarter;');
    await languages.getByRole('button', { name: '编辑 C++', exact: true }).click();
    await expect(cppSource).toHaveText('int cppStarter; // draft');
  });

  await test.step('scroll the last workbench panel to the viewport edge', async () => {
    await page.getByRole('button', { name: '题面', exact: true }).click();
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 720 });
      const geometry = await page.getByRole('main').evaluate((main) => {
        main.scrollTop = main.scrollHeight;
        window.scrollTo(0, document.documentElement.scrollHeight);
        const form = main.querySelector('form');
        const settings = main.querySelector('[aria-label="题目属性"]');
        if (!form || !settings) throw new Error('Workbench controls are missing.');
        const properties = settings.getBoundingClientRect();
        return {
          bottomGap: Math.abs(window.innerHeight - form.getBoundingClientRect().bottom),
          settingsClipped: properties.right - main.getBoundingClientRect().right,
          windowScroll: window.scrollY,
        };
      });
      expect(geometry.bottomGap).toBeLessThanOrEqual(1);
      expect(geometry.settingsClipped).toBeLessThanOrEqual(1);
      if (width === 1280) expect(geometry.windowScroll).toBe(0);
    }
  });
});

test('at 320px preparation offers a next step and requires confirmation before applying a fingerprint', async ({
  page,
}) => {
  const timestamp = '2026-11-24T01:00:00Z';
  const jobId = '29bbf628-189a-4db9-96d5-3e5807766ca5';
  const fingerprint = 'a'.repeat(64);
  const routeBase = `/api/admin/problems/${problemId}/authoring/jobs`;
  let applied = false;
  let hasJobs = false;
  const job = () => ({
    id: jobId,
    kind: 'BUILD',
    status: 'SUCCEEDED',
    stage: 'COMPLETE',
    rowVersion: 3,
    attempt: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    appliedAt: applied ? timestamp : null,
  });
  const asset = {
    digest: fingerprint,
    testcaseCount: 1,
    totalBytes: 4,
    updatedAt: timestamp,
    manifest: {
      testcaseCount: 1,
      totalBytes: 4,
      files: [
        { name: '01.in', sizeBytes: 3, sha256: 'b'.repeat(64) },
        { name: '01.out', sizeBytes: 1, sha256: 'c'.repeat(64) },
      ],
    },
  };
  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id: problemId,
        username: 'admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        rowVersion: 0,
      },
    }),
  );
  await page.route('**/api/auth/csrf', (route) =>
    success(route, {
      token: 'csrf-token-for-authoring',
      headerName: 'X-CSRF-Token',
    }),
  );
  await page.route(`**/api/admin/problems/${problemId}`, (route) =>
    success(route, {
      id: problemId,
      slug: 'sum',
      visibility: 'PRIVATE',
      status: 'ACTIVE',
      codeMode: 'ACM',
      title: '两数之和',
      statementMarkdown: '计算两数之和。',
      inputDescriptionMarkdown: '两个整数。',
      outputDescriptionMarkdown: '它们的和。',
      constraintsMarkdown: null,
      hintMarkdown: null,
      difficulty: 'EASY',
      tags: [],
      samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
      allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: '', judgeTemplate: null }],
      testData: applied ? asset : null,
      createdAt: timestamp,
      updatedAt: timestamp,
      publishedAt: null,
      rowVersion: 3,
    }),
  );
  await page.route(`**/api/admin/problems/${problemId}/publish-check`, (route) =>
    success(route, {
      ready: false,
      checks: [
        'CONTENT',
        'SAMPLES',
        'LANGUAGE',
        'TEST_DATA',
        'ONLINE_JUDGE_NODE',
        'CALIBRATION',
      ].map((code) => ({
        code,
        passed: false,
        message: '未就绪',
      })),
      languages: [
        {
          languageId: 'cpp',
          ready: false,
          checks: ['LANGUAGE', 'ONLINE_JUDGE_NODE', 'CALIBRATION'].map((code) => ({
            code,
            passed: false,
            message: code === 'CALIBRATION' ? 'C++ 缺少适用于当前测试数据的运行限制。' : '未就绪',
          })),
        },
      ],
    }),
  );
  await noCalibration(page);
  await page.route(`**${routeBase}`, (route) => success(route, { items: hasJobs ? [job()] : [] }));
  await page.route(`**${routeBase}/${jobId}`, (route) =>
    success(route, {
      job: job(),
      proposal: null,
      errorCode: null,
      reportAvailable: true,
      buildResult: {
        schemaVersion: 1,
        status: 'SUCCEEDED',
        stage: 'EXPORT',
        testDataDigest: fingerprint,
        testcaseCount: 1,
        languages: [
          {
            languageId: 'cpp',
            status: 'PASSED',
            verdict: 'AC',
            maxCpuNs: 1_000_000,
            maxMemoryBytes: 1024,
          },
        ],
      },
    }),
  );
  await page.route(`**${routeBase}/${jobId}/comparison`, (route) =>
    success(route, {
      status: 'NO_BASELINE',
      expectedDigest: null,
      actualDigest: fingerprint,
      changes: [],
    }),
  );
  await page.route(`**${routeBase}/${jobId}/candidate?*`, (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('testDataDigest')).toBe(fingerprint);
    expect(params.get('ordinal')).toBe('1');
    return success(route, {
      testDataDigest: fingerprint,
      names: ['01'],
      ordinal: 1,
      input: '3 4',
      output: '7',
    });
  });
  await page.route(`**${routeBase}/${jobId}/apply`, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ rowVersion: 3, testDataDigest: fingerprint });
    applied = true;
    await success(route, asset);
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/admin/problems/${problemId}?panel=calibration`);
  const steps = page.getByRole('toolbar', { name: '出题步骤' });
  const basics = steps.getByRole('button', { name: '题面', exact: true });
  const calibrate = steps.getByRole('button', { name: '运行限制', exact: true });
  const calibration = page.getByRole('region', { name: '运行限制', exact: true });
  await expect(calibrate).toHaveAttribute('aria-current', 'location');
  await expect(steps).toBeInViewport();
  await expect(calibration.getByText('添加测试数据后即可设置运行限制')).toBeVisible();
  await expect(calibration.getByRole('textbox', { name: /参考程序编辑器/ })).toHaveCount(0);
  await calibration.getByRole('button', { name: '去准备测试数据' }).press('Enter');
  const testData = page.getByRole('region', { name: '测试数据', exact: true });
  const zip = testData.getByRole('button', { name: 'ZIP 导入', exact: true });
  await expect(calibration).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await testData.getByRole('button', { name: '手写测试点', exact: true }).press('Enter');
  const addTestcase = page.getByRole('dialog', { name: '新增测试点', exact: true });
  await addTestcase.getByLabel('测试点名称').fill('draft');
  await addTestcase.getByRole('button', { name: '确定', exact: true }).click();
  await expect(testData.getByText(/留空会保存为空文件/)).toBeVisible();
  const draft = testData.getByRole('textbox', { name: 'draft.in', exact: true });
  await draft.fill('3 4');
  const dataStep = steps.getByRole('button', { name: '测试数据', exact: true });
  const unsaved = dataStep.getByText('未保存', { exact: true });
  await expect(unsaved).toBeInViewport();
  await expect(dataStep.getByText('待准备')).toHaveCount(0);
  await testData.getByRole('button', { name: '返回运行限制', exact: true }).press('Enter');
  await expect(unsaved).toBeVisible();
  await expect(calibration.getByRole('status')).toHaveText('测试数据尚未保存');
  await expect(calibration.getByText('新增 1 组 · 保存后共 1 组')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await calibration.getByRole('button', { name: '返回测试数据' }).press('Enter');
  await expect(draft).toHaveText('3 4');
  const discard = testData.getByRole('button', { name: '放弃修改', exact: true });
  const discardTestData = page.getByRole('dialog', { name: '放弃测试数据修改', exact: true });
  await discard.press('Enter');
  await discardTestData.getByRole('button', { name: '取消', exact: true }).click();
  await expect(testData.getByRole('tab', { name: 'draft.in', exact: true })).toBeVisible();
  await expect(draft).toHaveText('3 4');
  await discard.press('Enter');
  await discardTestData.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect(unsaved).toHaveCount(0);
  await expect(dataStep).toHaveAccessibleDescription('待准备');
  await expect(testData.getByRole('tab', { name: 'draft.in', exact: true })).toHaveCount(0);
  await zip.click();
  await expect(testData.getByText('01.in', { exact: true })).toBeVisible();
  await basics.click();
  await expect(testData).toBeHidden();
  await expect(calibrate).toHaveAccessibleDescription('等待测试数据');
  await steps.getByRole('button', { name: '测试数据', exact: true }).click();
  await expect(testData.getByRole('button', { name: '选择 ZIP' })).toBeVisible();
  await testData.getByRole('button', { name: '返回文件列表' }).click();
  await expect(zip).toBeVisible();
  await basics.click();
  await expect(testData).toBeHidden();

  const openAuthoring = page.getByRole('menuitem', { name: /^自动出题/ });
  await page.getByRole('button', { name: '更多操作', exact: true }).click();
  await openAuthoring.click();
  const dialog = page.getByRole('dialog', { name: '自动出题' });
  const history = dialog.getByRole('tab', { name: '任务记录' });
  await expect(dialog.getByText('还没有出题任务。')).toBeVisible();
  await dialog.getByRole('button', { name: '高级生成与验题' }).press('Enter');
  await expect(dialog.getByRole('textbox', { name: '生成器', exact: true })).toBeVisible();
  await expect(dialog.getByRole('tab', { name: '高级生成与验题' })).toBeFocused();
  await dialog.getByRole('tab', { name: '高级 JSON' }).click();
  await expect(dialog.getByRole('textbox', { name: '构建计划 JSON' })).toBeVisible();
  await history.click();
  await dialog.getByRole('button', { name: '创建 AI 提案' }).click();
  await expect(dialog.getByRole('textbox', { name: '知识点' })).toBeVisible();
  await expect(dialog.getByRole('tab', { name: 'AI 提案' })).toBeFocused();

  hasJobs = true;
  await dialog.getByRole('button', { name: '返回题目', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: '更多操作', exact: true }).click();
  await openAuthoring.click();
  await expect(history).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByText(/C\+\+ · 验题通过/)).toBeVisible();
  const missingLimits = dialog.getByText('C++ 缺少适用于当前测试数据的运行限制。', { exact: true });
  await expect(missingLimits).toHaveCount(0);
  const files = dialog.getByRole('region', { name: '候选测试数据' });
  await expect(files).toContainText('3 4');
  await expect(files).toContainText('7');
  await expect(dialog.getByRole('status').filter({ hasText: '测试数据尚未应用' })).toBeVisible();
  await expect(dialog.getByRole('link', { name: '查看报告' })).toHaveAttribute(
    'href',
    `${routeBase}/${jobId}/report`,
  );
  expect(
    await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.getByRole('button', { name: '应用到草稿' }).click();
  const confirm = page.getByRole('dialog', { name: '应用验题产物' });
  await expect(confirm).toBeVisible();
  expect(applied).toBe(false);
  await confirm.getByRole('button', { name: '应用到草稿' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: '设置运行限制' })).toBeVisible();
  await expect(missingLimits).toBeVisible();
  expect(applied).toBe(true);
  await dialog.getByRole('button', { name: '返回题目', exact: true }).click();
  await expect(dialog).toBeHidden();
  await calibrate.click();
  await expect(calibration.getByRole('button', { name: '保存限制' })).toBeVisible();
  await expect(calibration.getByRole('textbox', { name: /参考程序编辑器/ })).toHaveCount(0);
  await calibration.getByRole('button', { name: '用标程标定' }).click();
  await expect(calibration.getByRole('textbox', { name: /参考程序编辑器/ })).toBeVisible();
  await basics.click();
  await expect(calibration).toBeHidden();
  const hiddenData = steps.getByRole('button', { name: '测试数据', exact: true });
  await expect(hiddenData).toHaveAccessibleDescription('1 组');
  await hiddenData.click();
  await expect(testData.getByRole('button', { name: '01.in', exact: true })).toBeVisible();
  await zip.click();
  await expect(testData.getByText('内容变化后需重新设置运行限制。')).toBeVisible();
  await testData.getByLabel('测试数据 ZIP').setInputFiles({
    name: 'replacement.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('PK'),
  });
  const replace = page.getByRole('dialog', { name: '替换测试数据', exact: true });
  await replace.getByRole('button', { name: '取消', exact: true }).click();
  await expect(replace).toBeHidden();
  await expect(hiddenData).toHaveAccessibleDescription('1 组');
});

test('browse several previews without loading the editor and return to the selected row', async ({
  page,
}) => {
  await anonymous(page);
  const next = {
    ...summary,
    problemId: 'e27f407a-7d10-4615-b392-b13e249af918',
    slug: 'array-sum',
    title: '数组求和',
  };
  const items = [summary, next];
  let languageRequests = 0;
  await page.route('**/api/problems/*/languages', (route) => {
    languageRequests++;
    return success(route, { items: [] });
  });
  await page.route('**/api/problems?**', (route) =>
    success(route, { items }, { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } }),
  );
  for (const item of items)
    await page.route('**/api/problems/' + item.slug, (route) =>
      success(route, {
        ...item,
        allowedLanguages: item.allowedLanguages.map((language) => ({
          ...language,
          starterCode: '',
        })),
        statementMarkdown: '练习' + item.title,
        inputDescriptionMarkdown: '整数',
        outputDescriptionMarkdown: '和',
        constraintsMarkdown: null,
        hintMarkdown: null,
        samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
      }),
    );
  await page.goto('/problems?q=和&difficulty=EASY');
  const first = page.getByRole('button', { name: /^预览题面 · 两数之和/ });
  await first.click();
  const preview = page.getByRole('dialog', { name: '题面预览' });
  await expect(preview.getByRole('heading', { name: summary.title })).toBeVisible();
  await expect
    .poll(() =>
      preview.evaluate((element) =>
        Math.abs(window.innerWidth - element.getBoundingClientRect().right),
      ),
    )
    .toBeLessThanOrEqual(1);
  const width = await preview.evaluate((element) => element.getBoundingClientRect().width);
  expect(width).toBeGreaterThanOrEqual(720);
  expect(width).toBeLessThanOrEqual(768);
  expect(
    await preview.getByRole('article').evaluate((el) => el.clientWidth),
  ).toBeGreaterThanOrEqual(700);
  await expect(preview.getByRole('navigation', { name: '题面章节' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(first).toBeFocused();
  await page.setViewportSize({ width: 320, height: 720 });
  await first.press('Enter');
  await preview.getByRole('button', { name: '预览下一题' }).click();
  await expect(preview.getByRole('heading', { name: next.title })).toBeVisible();
  await expect(preview.getByRole('link', { name: '打开题目' })).toBeInViewport();
  expect(await preview.evaluate((element) => element.getBoundingClientRect().width)).toBe(320);
  expect(languageRequests).toBe(0);
  await preview.getByRole('link', { name: '打开题目' }).click();
  await expect(page).toHaveURL(/array-sum\?catalog=/);
  await page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题库' })
    .click();
  await expect(page.getByRole('link', { name: next.title, exact: true })).toBeFocused();
  await expect(page.getByRole('searchbox', { name: '关键词' })).toHaveValue('和');
  await expect(page.getByRole('button', { name: '简单', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('catalog tag and language counts open their own lists and restore focus', async ({ page }) => {
  await anonymous(page);
  const tags = ['数组', '哈希表', '排序', '图论', '枚举'];
  const languages = [
    { id: 'cpp', displayName: 'C++' },
    { id: 'java', displayName: 'Java' },
    { id: 'pypy', displayName: 'Python (PyPy 3)' },
    { id: 'c', displayName: 'C' },
  ];
  await page.route('**/api/problems?**', (route) =>
    success(
      route,
      { items: [{ ...summary, tags, allowedLanguages: languages }] },
      { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
    ),
  );
  await page.goto('/problems');
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 720 });
    const tagTrigger = page.getByRole('button', { name: '查看全部 5 个标签' });
    await expect(tagTrigger).toHaveText('+2');
    if (width === 320) await tagTrigger.click();
    else await tagTrigger.press('Enter');
    const tagList = page.getByRole('dialog', { name: '题目标签' });
    await expect(tagList.getByRole('listitem')).toHaveText(tags);
    await page.keyboard.press('Escape');
    await expect(tagTrigger).toBeFocused();
    await expect(page).toHaveURL(/\/problems(?:\?|$)/);
    const trigger = page.getByRole('button', { name: '查看全部 4 门配置语言' });
    await expect(trigger).toHaveText('+2');
    await trigger.press('Enter');
    const list = page.getByRole('dialog', { name: '配置语言' });
    await expect(list.getByRole('listitem')).toHaveText(languages.map((item) => item.displayName));
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(page).toHaveURL(/\/problems(?:\?|$)/);
  }
});
