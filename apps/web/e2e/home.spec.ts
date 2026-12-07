import { expect, type Route, test } from '@playwright/test';

const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const problem = {
  problemId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772',
  slug: 'range-sum',
  title: '区间求和',
  difficulty: 'EASY',
  tags: ['数组'],
  codeMode: 'ACM',
  allowedLanguages: [{ id: 'cpp', displayName: 'C++' }],
};

function success(route: Route, data: object, meta: object = {}) {
  return route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    json: { data, meta: { requestId, ...meta } },
  });
}

test('the guest home offers real recent problems and sends a typed query to the catalog at 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route('**/api/auth/session', (route) => success(route, { authenticated: false }));
  await page.route('**/api/problems?**', (route) =>
    success(
      route,
      { items: [problem] },
      { pagination: { kind: 'cursor', hasMore: false, nextCursor: null } },
    ),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /算法练习.*在线评测/ })).toBeVisible();
  await expect(page.getByRole('link', { name: '浏览题库' })).toBeInViewport();
  const recent = page.getByRole('region', { name: '最近更新' });
  await expect(recent.getByRole('link', { name: /区间求和/ })).toHaveAttribute(
    'href',
    '/problems/range-sum',
  );
  await expect(page.locator('main').getByRole('link', { name: '管理中心' })).toHaveCount(0);

  const art = page.locator('main img[src="/art/algorithm-study.webp"]');
  await expect
    .poll(() => art.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  const search = page.getByRole('searchbox', { name: '题目标题或标识' });
  await search.fill('  区间  ');
  await search.press('Enter');
  await expect(page).toHaveURL(
    (url) => url.pathname === '/problems' && url.searchParams.get('q') === '区间',
  );
  await expect(page.getByRole('link', { name: '区间求和', exact: true })).toBeVisible();
});
