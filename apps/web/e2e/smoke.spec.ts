import type { Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';

const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const csrfToken = 'csrf-token-that-is-long-enough';
const temporaryPassword = 'Temporary-Password-42!';

type Session = { authenticated: false } | { authenticated: true; user: ReturnType<typeof account> };

function account(
  overrides: Partial<{
    id: string;
    username: string;
    role: 'USER' | 'ADMIN';
    status: 'ACTIVE' | 'DISABLED';
    passwordChangeRequired: boolean;
    rowVersion: number;
  }> = {},
) {
  return {
    id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
    username: 'alice',
    role: 'USER' as const,
    status: 'ACTIVE' as const,
    passwordChangeRequired: false,
    createdAt: '2026-08-26T01:00:00Z',
    updatedAt: '2026-08-26T01:00:00Z',
    rowVersion: 0,
    ...overrides,
  };
}

async function apiSuccess(
  route: Route,
  data: object,
  options: { status?: number; headers?: Record<string, string>; meta?: object } = {},
) {
  await route.fulfill({
    status: options.status ?? 200,
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId, ...options.headers },
    body: JSON.stringify({ data, meta: { requestId, ...options.meta } }),
  });
}

async function apiProblem(route: Route, status: number, code: string, title: string) {
  await route.fulfill({
    status,
    contentType: 'application/problem+json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({
      type: `urn:cherry-oj:problem:${code.toLowerCase().replaceAll('_', '-')}`,
      title,
      status,
      code,
      instance: `urn:cherry-oj:request:${requestId}`,
      meta: { requestId },
    }),
  });
}

async function mockSession(page: Page, readSession: () => Session) {
  await page.route('**/api/auth/session', (route) => apiSuccess(route, readSession()));
}

async function mockCsrf(page: Page) {
  await page.route('**/api/auth/csrf', (route) =>
    apiSuccess(route, { token: csrfToken, headerName: 'X-CSRF-Token' }),
  );
}

test('opens an anonymous application shell without protected-content flash', async ({ page }) => {
  await mockSession(page, () => ({ authenticated: false }));

  await page.goto('/');

  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await expect(page.getByRole('link', { name: '登录' })).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '题库', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: '提交记录' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /账号菜单/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '用户管理' })).toHaveCount(0);
  const headerLinkDecorations = await page
    .locator('header a')
    .evaluateAll((links) => links.map((link) => getComputedStyle(link).textDecorationLine));
  expect(headerLinkDecorations).not.toContain('underline');
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  const userShellSurfaces = await page.evaluate(() => {
    const main = document.querySelector('main');
    const header = document.querySelector('header');
    if (main === null || header === null) throw new Error('User shell landmarks are missing.');
    return {
      headerBorder: getComputedStyle(header).borderBottomWidth,
      headerBackground: getComputedStyle(header).backgroundColor,
      canvasBackground: getComputedStyle(main.parentElement ?? main).backgroundColor,
      mainBottom: main.getBoundingClientRect().bottom,
      viewportHeight: window.innerHeight,
    };
  });
  expect(userShellSurfaces.headerBorder).toBe('1px');
  expect(userShellSurfaces.headerBackground).not.toBe('rgba(0, 0, 0, 0)');
  expect(
    Math.abs(userShellSurfaces.mainBottom - userShellSurfaces.viewportHeight),
  ).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 320, height: 720 });
  let finishSession = () => {};
  const delayedSession = new Promise<void>((resolve) => {
    finishSession = resolve;
  });
  await page.route('**/api/auth/session', async (route) => {
    await delayedSession;
    await apiSuccess(route, { authenticated: false });
  });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.locator('header').getByRole('status').filter({ hasText: '正在检查登录状态…' }),
    ).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  } finally {
    finishSession();
  }
  await expect(page.getByRole('link', { name: '登录', exact: true })).toBeVisible();
});

test('keeps login title, form and feedback in one responsive column', async ({ page }) => {
  await mockSession(page, () => ({ authenticated: false }));
  await mockCsrf(page);
  await page.route('**/api/auth/login', (route) =>
    apiProblem(route, 401, 'INVALID_CREDENTIALS', '用户名或密码错误'),
  );

  await page.setViewportSize({ width: 1440, height: 1024 });
  await page.goto('/login');

  const heading = page.getByRole('heading', { level: 1, name: '登录 Cherry OJ' });
  await expect(heading).toBeVisible();
  await expect(page.locator('main img:not([alt=""]), main h2')).toHaveCount(0);
  await expect(page.locator('main form')).toHaveCount(1);
  await expect(page.locator('main').getByRole('link')).toHaveCount(0);
  const desktopGeometry = await page.evaluate(() => {
    const title = document.querySelector('h1');
    const form = document.querySelector('form');

    if (title === null || form === null) {
      throw new Error('Login page regions are missing.');
    }
    return {
      titleBottom: title.getBoundingClientRect().bottom,
      formTop: form.getBoundingClientRect().top,
      formLeft: form.getBoundingClientRect().left,
      formWidth: form.getBoundingClientRect().width,
      pageHeight: document.documentElement.scrollHeight,
      titleLeft: title.getBoundingClientRect().left,
      viewportHeight: window.innerHeight,
    };
  });
  expect(desktopGeometry.titleBottom).toBeLessThan(desktopGeometry.formTop);
  expect(Math.abs(desktopGeometry.titleLeft - desktopGeometry.formLeft)).toBeLessThan(1);
  expect(desktopGeometry.formWidth).toBeLessThanOrEqual(512);
  expect(desktopGeometry.formWidth).toBeGreaterThan(280);
  expect(desktopGeometry.pageHeight).toBeLessThanOrEqual(desktopGeometry.viewportHeight);

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect
    .poll(() =>
      page.evaluate(() => ({
        horizontal: document.documentElement.scrollWidth - window.innerWidth,
        vertical: document.documentElement.scrollHeight - window.innerHeight,
      })),
    )
    .toEqual({ horizontal: 0, vertical: 0 });

  await page.getByLabel('用户名').fill('alice');
  await page.getByLabel('密码', { exact: true }).fill(temporaryPassword);
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => ({
        horizontal: document.documentElement.scrollWidth - window.innerWidth,
        vertical: document.documentElement.scrollHeight - window.innerHeight,
      })),
    )
    .toEqual({ horizontal: 0, vertical: 0 });

  await page.setViewportSize({ width: 320, height: 720 });
  await expect(heading).toBeInViewport();
  await expect(page.getByRole('button', { name: '登录' })).toBeInViewport();
  const loginForm = page.locator('main form');
  expect(
    await loginForm.evaluate((form) => form.scrollWidth - form.clientWidth),
  ).toBeLessThanOrEqual(1);
  const horizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(horizontalOverflow).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 640, height: 720 });
  await expect(heading).toBeInViewport();
  await expect(page.getByRole('button', { name: '登录' })).toBeInViewport();
  const zoomEquivalentOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(zoomEquivalentOverflow).toBeLessThanOrEqual(1);
});

test('explains native login validation in Chinese without sending invalid credentials', async ({
  page,
}) => {
  let loginCalls = 0;
  await mockSession(page, () => ({ authenticated: false }));
  await page.route('**/api/auth/login', (route) => {
    loginCalls += 1;
    return route.abort();
  });

  await page.goto('/login');
  await page.getByRole('button', { name: '登录' }).click();

  await expect(page.getByLabel('用户名')).toBeFocused();
  expect(
    await page
      .getByLabel('用户名')
      .evaluate((input: HTMLInputElement) => input.validity.valueMissing),
  ).toBe(true);
  await expect(page.getByLabel('用户名')).toHaveAccessibleDescription('请输入用户名。');
  await expect(page.getByLabel('密码', { exact: true })).toHaveAccessibleDescription(
    '请输入密码。',
  );
  await page.getByLabel('用户名').fill('a');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByLabel('用户名')).toHaveAccessibleDescription('用户名需为 3–64 个字符。');
  await page.getByLabel('用户名').fill('_abc');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByLabel('用户名')).toHaveAccessibleDescription(/请以英文字母或数字开头/);
  await page.getByLabel('用户名').fill('valid-user_01');
  await expect(page.getByLabel('用户名')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('用户名')).toHaveAccessibleDescription('');
  const password = page.getByLabel('密码', { exact: true });
  await password.fill(temporaryPassword);
  await expect(password).not.toHaveAttribute('aria-invalid', 'true');
  await expect(password).toHaveAccessibleDescription('');
  expect(loginCalls).toBe(0);
});

test('renders judge-node status inside the admin shell at both routes', async ({ page }) => {
  const admin = account({ username: 'root-admin', role: 'ADMIN' });
  const requestedApiPaths: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) requestedApiPaths.push(url.pathname);
  });
  await mockSession(page, () => ({ authenticated: true, user: admin }));
  await page.route('**/api/admin/judging/judge-nodes', (route) => apiSuccess(route, { items: [] }));

  await page.route('**/api/admin/problems?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('visibility')).toBe('PRIVATE');
    expect(params.get('status')).toBe('ACTIVE');
    return apiSuccess(
      route,
      { items: [] },
      {
        meta: { pagination: { kind: 'page', page: 1, size: 20, totalElements: 0, totalPages: 0 } },
      },
    );
  });
  for (const path of ['/admin', '/admin/dashborad']) {
    await page.goto(path);
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('link', { name: '总览' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('navigation', { name: '管理主导航' })).toBeVisible();
    const main = page.locator('#admin-main');
    await expect(main.getByRole('heading', { name: '判题节点' })).toBeVisible();
    await expect(main.getByText('还没有登记的判题节点')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toHaveCount(0);
    const headerLinkDecorations = await page
      .locator('header a')
      .evaluateAll((links) => links.map((link) => getComputedStyle(link).textDecorationLine));
    expect(headerLinkDecorations).not.toContain('underline');

    await expect(main.getByText('还没有在用的私有题')).toBeVisible();
    await expect(main.getByRole('button', { name: '新建题目' })).toBeInViewport();
    await expect(main.getByRole('button', { name: '导入题包' })).toBeInViewport();
    const header = await page.getByRole('banner').boundingBox();
    const bounds = await main.boundingBox();
    if (!header || !bounds) throw new Error('Admin landmarks missing');
    const sidebar = (page.viewportSize()?.width ?? 0) >= 768;
    expect(bounds.y).toBe(sidebar ? 0 : header.height);
    expect(bounds.x).toBe(sidebar ? header.width : 0);
    expect(bounds.x + bounds.width).toBe(page.viewportSize()?.width);
    expect(bounds.height + bounds.y).toBe(page.viewportSize()?.height);
  }

  await expect(page.locator('header').getByRole('link', { name: /用户端/ })).toHaveCount(0);
  await page.getByRole('button', { name: /账号菜单，root-admin/ }).click();
  await expect(page.getByRole('menuitem', { name: '返回用户端' })).toBeVisible();
  await page.keyboard.press('Escape');

  expect(new Set(requestedApiPaths)).toEqual(
    new Set(['/api/auth/session', '/api/admin/judging/judge-nodes', '/api/admin/problems']),
  );
});

test('the admin workspace reaches the visible bottom when browser controls retract', async ({
  page,
}) => {
  const admin = account({ username: 'root-admin', role: 'ADMIN' });
  await mockSession(page, () => ({ authenticated: true, user: admin }));
  await page.route('**/api/admin/judging/judge-nodes', (route) => apiSuccess(route, { items: [] }));
  await page.goto('/admin');
  const main = page.getByRole('main');
  await expect(main.getByText('还没有登记的判题节点')).toBeVisible();

  const cdp = await page.context().newCDPSession(page);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await cdp.send('Emulation.setSmallViewportHeightDifferenceOverride', { difference: 64 });
    expect(
      await main.evaluate((element) =>
        element.contains(document.elementFromPoint(window.innerWidth - 8, window.innerHeight - 1)),
      ),
    ).toBe(true);
    expect(
      await main.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
});

test('account pagination preserves rows and locks previous actions until the next page arrives', async ({
  page,
}) => {
  const admin = account({ username: 'root-admin', role: 'ADMIN' });
  await mockSession(page, () => ({ authenticated: true, user: admin }));
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/admin/users?**', async (route) => {
    const number = Number(new URL(route.request().url()).searchParams.get('page'));
    if (number === 2) await pending;
    return apiSuccess(
      route,
      {
        items: [
          account({
            id: `d0e35399-6487-4ac8-8138-00000000000${number}`,
            username: `user-${number}`,
          }),
        ],
      },
      {
        meta: {
          pagination: { kind: 'page', page: number, size: 20, totalElements: 21, totalPages: 2 },
        },
      },
    );
  });
  await page.goto('/admin/users?page=1');
  const first = page.getByText('user-1', { exact: true });
  const next = page.getByRole('button', { name: '下一页' });
  await expect(first).toBeVisible();
  await next.press('Enter');
  await expect(page.getByText('正在加载第 2 页…')).toBeVisible();
  await expect(first).toBeVisible();
  await expect(page.getByRole('button', { name: 'user-1 的更多操作' })).toHaveCount(0);
  await expect(next).toBeDisabled();
  await expect(page.getByRole('heading', { name: '账号' })).toBeFocused();
  release();
  await expect(page.getByRole('button', { name: 'user-2 的更多操作' })).toBeEnabled();
  await expect(first).toHaveCount(0);
  await expect(page.getByRole('button', { name: '上一页' })).toBeEnabled();
});

test('keeps the desktop admin navigation fixed and scrolls only the main content', async ({
  page,
}) => {
  const admin = account({ username: 'root-admin', role: 'ADMIN' });
  const users = Array.from({ length: 20 }, (_, index) =>
    account({
      id: `d0e35399-6487-4ac8-8138-${String(index).padStart(12, '0')}`,
      username: `user-${String(index).padStart(2, '0')}`,
    }),
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await mockSession(page, () => ({ authenticated: true, user: admin }));
  await page.route('**/api/admin/users?page=1&size=20', (route) =>
    apiSuccess(
      route,
      { items: users },
      {
        meta: {
          pagination: { kind: 'page', page: 1, size: 20, totalElements: 20, totalPages: 1 },
        },
      },
    ),
  );

  await page.goto('/admin/users?page=1');
  await expect(page.getByRole('button', { name: '新建账号' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'user-00' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '管理主导航' })).toBeVisible();
  await page.getByRole('button', { name: 'user-04 的更多操作' }).click();
  await page.getByRole('menuitem', { name: '停用' }).click();
  await page
    .getByRole('dialog', { name: '停用账号 user-04' })
    .getByRole('button', { name: '取消' })
    .click();
  await page.getByRole('button', { name: 'user-04 的更多操作' }).click();
  await page.getByRole('menuitem', { name: '重置密码' }).click();
  await page
    .getByRole('dialog', { name: '重置 user-04 的密码' })
    .getByRole('button', { name: '取消' })
    .click();
  await page.getByRole('searchbox', { name: '查找本页用户名' }).fill('user-04');
  await expect(page.getByRole('row').filter({ hasText: 'user-' })).toHaveCount(1);
  await page
    .getByRole('group', { name: '本页账号筛选' })
    .getByRole('button', { name: '已停用' })
    .click();
  await expect(page.getByText('本页没有符合条件的账号')).toBeVisible();
  await page.getByRole('button', { name: '清除筛选' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'user-' })).toHaveCount(20);
  const geometry = await page.evaluate(() => {
    const header = document.querySelector('header');
    const main = document.querySelector<HTMLElement>('#admin-main');
    const firstPanel = main?.querySelector('h1')?.parentElement;
    const navigation = document.querySelector('header nav');
    if (
      header === null ||
      main === null ||
      firstPanel === null ||
      firstPanel === undefined ||
      navigation === null
    )
      throw new Error('Admin layout regions are missing.');
    const navigationTop = navigation.getBoundingClientRect().top;
    main.scrollTop = 240;
    return {
      firstContentInset:
        firstPanel.getBoundingClientRect().top + main.scrollTop - main.getBoundingClientRect().top,
      mainClientHeight: main.clientHeight,
      mainScrollHeight: main.scrollHeight,
      mainScrollTop: main.scrollTop,
      navigationMovement: navigation.getBoundingClientRect().top - navigationTop,
      windowScrollY: window.scrollY,
    };
  });

  expect(geometry.firstContentInset).toBe(32);
  expect(geometry.mainScrollHeight).toBeGreaterThan(geometry.mainClientHeight);
  expect(geometry.mainScrollTop).toBeGreaterThan(0);
  expect(Math.abs(geometry.navigationMovement)).toBeLessThanOrEqual(1);
  expect(geometry.windowScrollY).toBe(0);
});

test('a long account name fits on mobile and the menu returns keyboard focus', async ({ page }) => {
  const username = 'a'.repeat(64);
  await page.setViewportSize({ width: 320, height: 620 });
  await mockSession(page, () => ({ authenticated: true, user: account({ username }) }));
  await page.goto('/');
  const trigger = page.getByRole('button', { name: `账号菜单，${username}` });
  await trigger.press('Enter');
  const identity = page.getByRole('group', { name: '当前账号' });
  await expect(identity.getByText(username)).toBeInViewport({ ratio: 1 });
  expect(await identity.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  const menu = page.getByRole('menu', { name: /账号菜单/ });
  await expect(menu.getByRole('menuitem')).toHaveText(['提交记录', '修改密码', '退出登录']);
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole('menuitem', { name: '修改密码' }).click();
  await expect(page).toHaveURL(/\/account\/password/);
});

test('keeps authenticated account actions in one recoverable menu', async ({ page }) => {
  const admin = account({ username: 'root-admin', role: 'ADMIN' });
  let session: Session = { authenticated: true, user: admin };
  let logoutCalls = 0;
  let respond: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    respond = resolve;
  });
  await mockSession(page, () => session);
  await mockCsrf(page);
  await page.route('**/api/auth/logout', async (route) => {
    logoutCalls += 1;
    expect(route.request().headers()['x-csrf-token']).toBe(csrfToken);
    if (logoutCalls === 1) {
      await pending;
      await apiProblem(route, 503, 'SERVICE_UNAVAILABLE', '服务暂时不可用');
      return;
    }
    session = { authenticated: false };
    await route.fulfill({ status: 204, headers: { 'X-Request-Id': requestId } });
  });

  await page.goto('/');
  const accountMenuTrigger = page.getByRole('button', { name: /账号菜单，root-admin/ });
  await expect(accountMenuTrigger).toBeVisible();
  await accountMenuTrigger.click();
  const accountMenu = page.getByRole('menu', { name: /账号菜单，root-admin/ });
  const identity = page.getByRole('group', { name: '当前账号' });
  await expect(identity.getByText('root-admin')).toBeVisible();
  await expect(identity.getByText('管理员')).toBeVisible();
  await expect(accountMenu.getByRole('menuitem', { name: '修改密码' })).toBeVisible();
  await expect(accountMenu.getByRole('menuitem', { name: '管理中心' })).toBeVisible();

  await accountMenu.getByRole('menuitem', { name: '退出登录' }).click();
  try {
    await expect.poll(() => logoutCalls).toBe(1);
    await expect(accountMenu.getByRole('menuitem', { name: '退出中…' })).toBeDisabled();
  } finally {
    respond();
  }
  await expect(page.getByRole('alert')).toContainText('身份服务暂时不可用');
  await expect(accountMenu.getByRole('menuitem', { name: '重试退出' })).toBeEnabled();
  await page.keyboard.press('Escape');
  const failedTrigger = page.getByRole('button', { name: /上次退出失败/ });
  await expect(failedTrigger).toBeFocused();
  await expect(failedTrigger).toContainText('退出失败');
  await failedTrigger.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('menuitem', { name: '重试退出' }).click();

  await expect.poll(() => logoutCalls).toBe(2);
  await expect(page).toHaveURL('/login');
  await expect(page.getByRole('heading', { name: '登录 Cherry OJ' })).toBeVisible();
});

test('recovers from rate limiting, prevents duplicate login, and keeps secrets out of browser storage', async ({
  page,
}) => {
  let session: Session = { authenticated: false };
  let loginCalls = 0;
  let releaseLogin: () => void = () => undefined;
  const loginGate = new Promise<void>((resolve) => {
    releaseLogin = resolve;
  });
  await mockSession(page, () => session);
  await mockCsrf(page);
  await page.route('**/api/auth/login', async (route) => {
    loginCalls += 1;
    expect(route.request().headers()['x-csrf-token']).toBe(csrfToken);
    expect(await route.request().postDataJSON()).toEqual({
      username: 'alice',
      password: 'Secret-Password-42!',
    });
    if (loginCalls === 1) {
      await apiProblem(route, 429, 'RATE_LIMITED', '请求过于频繁');
      return;
    }
    await loginGate;
    session = { authenticated: true, user: account() };
    await apiSuccess(route, {
      ...session,
      accessToken: 'server-must-never-send-this',
      loginGrant: 'server-must-never-send-this-either',
    });
  });

  await page.goto('/login?returnTo=https%3A%2F%2Fevil.example%2Fsteal');
  await page.getByLabel('用户名').fill('alice');
  await page.getByLabel('密码', { exact: true }).fill('Secret-Password-42!');
  await page.getByRole('button', { name: '登录' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('尝试次数过多，请稍后再试。');
  await expect(alert).toBeFocused();

  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('button', { name: '正在登录…' })).toBeDisabled();
  await page.getByLabel('密码', { exact: true }).press('Enter');
  releaseLogin();

  await expect(page).toHaveURL('/');
  expect(loginCalls).toBe(2);
  const storageState = await page.context().storageState();
  const sessionStorageSnapshot = await page.evaluate<string>(
    'JSON.stringify(Object.entries(window.sessionStorage))',
  );
  const persistedState = `${JSON.stringify(storageState)}${sessionStorageSnapshot}`;
  expect(persistedState).not.toContain('Secret-Password-42!');
  expect(persistedState).not.toContain('server-must-never-send-this');
  expect(persistedState).not.toContain(csrfToken);
  expect(page.url()).not.toContain('Secret-Password-42!');
  await expect(page.locator('body')).not.toContainText('Secret-Password-42!');
  await expect(page.locator('body')).not.toContainText('server-must-never-send-this');
});

test('returns a first-login user to their task after retrying password change', async ({
  page,
}) => {
  let session: Session = { authenticated: false };
  let passwordChanged = false;
  const task = '/problems?difficulty=EASY&sort=UPDATED_DESC&size=20#problem-set';
  await mockSession(page, () => session);
  await mockCsrf(page);
  await page.route('**/api/auth/login', async (route) => {
    expect(await route.request().postDataJSON()).toEqual({
      username: 'alice',
      password: passwordChanged ? 'A-New-Password-42!' : temporaryPassword,
    });
    session = {
      authenticated: true,
      user: account({ passwordChangeRequired: !passwordChanged }),
    };
    await apiSuccess(route, session);
  });
  await page.route('**/api/auth/password/change', async (route) => {
    expect(route.request().headers()['x-csrf-token']).toBe(csrfToken);
    const request = (await route.request().postDataJSON()) as object;
    if ('currentPassword' in request && request.currentPassword === 'wrong-password') {
      await apiProblem(route, 401, 'AUTHENTICATION_FAILED', '认证失败');
      return;
    }
    expect(request).toEqual({
      currentPassword: temporaryPassword,
      newPassword: 'A-New-Password-42!',
    });
    passwordChanged = true;
    session = { authenticated: false };
    await route.fulfill({ status: 204, headers: { 'X-Request-Id': requestId } });
  });

  await page.goto(task);
  await page.getByRole('link', { name: '登录' }).click();
  await expect(page).toHaveURL(
    (url) => url.pathname === '/login' && url.searchParams.get('returnTo') === task,
  );
  await page.getByLabel('用户名').fill('alice');
  await page.getByLabel('密码', { exact: true }).fill(temporaryPassword);
  await page.getByRole('button', { name: '登录' }).click();
  const passwordForm = (url: URL) =>
    url.pathname === '/account/password' && url.searchParams.get('returnTo') === task;
  await expect(page).toHaveURL(passwordForm);

  const currentPassword = page.getByLabel('当前密码');
  const newPassword = page.getByLabel('新密码（至少 12 位）');
  const submit = page.getByRole('button', { name: '修改密码并退出' });
  await currentPassword.fill('wrong-password');
  await newPassword.fill('short');
  await page.getByLabel('确认新密码').fill('short');
  await submit.click();
  await expect(newPassword).toHaveAccessibleDescription('密码需为 12–128 个字符。');
  await newPassword.fill('A-New-Password-42!');
  await expect(newPassword).toHaveAccessibleDescription('');
  await page.getByLabel('确认新密码').fill('different-password');
  await expect(page.getByText('两次输入的新密码不一致。')).toBeVisible();
  await page.getByLabel('确认新密码').fill('A-New-Password-42!');
  await submit.click();
  await expect(page.getByText('当前密码验证失败，请重新输入。')).toBeVisible();
  await expect(currentPassword).toBeFocused();
  await expect(currentPassword).toBeEmpty();
  await expect(newPassword).toHaveValue('A-New-Password-42!');
  await expect(page).toHaveURL(passwordForm);

  await currentPassword.fill(temporaryPassword);
  await submit.click();
  await expect(page).toHaveURL(
    (url) => url.pathname === '/login' && url.searchParams.get('returnTo') === task,
  );
  await expect(page.getByRole('heading', { name: '登录 Cherry OJ' })).toBeVisible();
  await page.getByLabel('用户名').fill('alice');
  await page.getByLabel('密码', { exact: true }).fill('A-New-Password-42!');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page).toHaveURL(task);
});

test('lets an admin manage users and reveals a temporary password only once', async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  const admin = account({ username: 'root-admin', role: 'ADMIN' });
  const disabledUser = account({
    id: 'a8412346-edf1-47d5-8eca-ceb29837b2ac',
    username: 'disabled-user',
    status: 'DISABLED',
    rowVersion: 3,
  });
  let statusChanges = 0;
  let passwordResets = 0;
  await page.setViewportSize({ width: 360, height: 800 });
  await mockSession(page, () => ({ authenticated: true, user: admin }));
  await mockCsrf(page);
  await page.route('**/api/admin/users?page=1&size=20', (route) =>
    apiSuccess(
      route,
      { items: [admin, disabledUser] },
      {
        meta: {
          pagination: { kind: 'page', page: 1, size: 20, totalElements: 2, totalPages: 1 },
        },
      },
    ),
  );
  await page.route('**/api/admin/users', async (route) => {
    expect(route.request().headers()['x-csrf-token']).toBe(csrfToken);
    const input = (await route.request().postDataJSON()) as { username: string };
    if (input.username === 'disabled-user') {
      await apiProblem(route, 409, 'USERNAME_ALREADY_EXISTS', '用户名已经存在');
      return;
    }
    expect(input).toEqual({ username: 'new-user' });
    await apiSuccess(
      route,
      { user: account({ username: 'new-user' }), temporaryPassword },
      { status: 201, headers: { Location: '/api/admin/users/new-user' } },
    );
  });
  await page.route(`**/api/admin/users/${disabledUser.id}/status`, async (route) => {
    statusChanges += 1;
    expect(await route.request().postDataJSON()).toEqual({ status: 'ACTIVE', rowVersion: 3 });
    await apiSuccess(route, { ...disabledUser, status: 'ACTIVE', rowVersion: 4 });
  });
  await page.route(`**/api/admin/users/${disabledUser.id}/password-reset`, async (route) => {
    passwordResets += 1;
    expect(await route.request().postDataJSON()).toEqual({ rowVersion: 3 });
    await apiSuccess(route, { temporaryPassword: 'Reset-Password-42!' });
  });

  await page.goto('/admin/users?page=1');
  await expect(page.getByRole('heading', { level: 1, name: '账号' })).toBeVisible();
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await expect(page.getByRole('row', { name: '已停用', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '新建账号' })).toBeInViewport();
  const navigationTrigger = page.getByRole('button', { name: '打开管理导航' });
  await navigationTrigger.click();
  const mobileNavigation = page.getByRole('navigation', { name: '移动管理导航' });
  await expect(mobileNavigation).toBeVisible();
  await expect(mobileNavigation.getByRole('link', { name: '账号' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByRole('button', { name: '关闭管理导航' }).click();
  await expect(navigationTrigger).toBeFocused();
  await expect(page.getByRole('button', { name: 'root-admin 的更多操作' })).toHaveCount(0);

  const disabledRowActions = page.getByRole('button', { name: 'disabled-user 的更多操作' });
  await disabledRowActions.click();
  await page.getByRole('menuitem', { name: '恢复' }).click();
  await page
    .getByRole('dialog', { name: '恢复账号 disabled-user' })
    .getByRole('button', { name: '确认恢复' })
    .click();
  await expect.poll(() => statusChanges).toBe(1);
  await disabledRowActions.click();
  await page.getByRole('menuitem', { name: '重置密码' }).click();
  await page
    .getByRole('dialog', { name: '重置 disabled-user 的密码' })
    .getByRole('button', { name: '确认重置' })
    .click();
  await expect(page.getByRole('dialog', { name: '一次性临时密码' })).toContainText(
    'Reset-Password-42!',
  );
  expect(passwordResets).toBe(1);
  const credentials = page.getByRole('dialog', { name: '一次性临时密码' });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  await credentials.getByRole('button', { name: '复制' }).press('Enter');
  await expect(credentials.getByRole('status')).toHaveText('复制失败，请手动选择复制');
  await expect(credentials.getByText('Reset-Password-42!')).toBeVisible();
  await page.getByRole('button', { name: '我已保存，关闭' }).click();
  await expect(page.getByText('Reset-Password-42!')).toHaveCount(0);

  await page.getByRole('button', { name: '新建账号' }).click();
  const createDialog = page.getByRole('dialog', { name: '新建账号' });
  const username = createDialog.getByLabel('用户名');
  const createAccount = createDialog.getByRole('button', { name: '创建账号' });
  await expect(username).toBeFocused();
  await username.fill('a');
  await createAccount.click();
  await expect(username).toHaveAccessibleDescription('用户名需为 3–64 个字符。');
  await username.fill('disabled-user');
  await createAccount.click();
  await expect(createDialog.getByRole('alert')).toHaveText('该用户名已存在。');
  await expect(username).toBeFocused();
  await expect(username).toHaveValue('disabled-user');
  await expect(username).toHaveAttribute('aria-invalid', 'true');
  await username.fill('new-user');
  await expect(createDialog.getByRole('alert')).toHaveCount(0);
  await createAccount.click();
  await expect(credentials).toContainText(temporaryPassword);
  await expect(credentials.getByRole('status')).toBeEmpty();
  await page.evaluate(() => {
    let denied = true;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText() {
          if (denied) {
            denied = false;
            return Promise.reject(new DOMException('Clipboard denied', 'NotAllowedError'));
          }
          return Promise.resolve();
        },
      },
    });
  });
  const copy = credentials.getByRole('button', { name: '复制' });
  await copy.click();
  await expect(credentials.getByRole('status')).toHaveText('复制失败，请手动选择复制');
  await expect(credentials.getByText(temporaryPassword)).toBeVisible();
  await copy.click();
  await expect(credentials.getByRole('status')).toHaveText('已复制');
  await credentials.getByRole('button', { name: '我已保存，关闭' }).click();
  await expect(page.getByText(temporaryPassword)).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('redirects a signed-in non-admin away from user management', async ({ page }) => {
  await mockSession(page, () => ({ authenticated: true, user: account() }));

  await page.goto('/admin/users?page=1');

  await expect(page).toHaveURL('/forbidden');
  await expect(page.getByRole('heading', { name: '无权访问' })).toBeVisible();
});

test('a stale account action stays in context until the admin refreshes the filtered list', async ({
  page,
}) => {
  const admin = account({ username: 'root-admin', role: 'ADMIN' });
  await mockSession(page, () => ({ authenticated: true, user: admin }));
  await mockCsrf(page);
  let user = account({ id: 'a8412346-edf1-47d5-8eca-ceb29837b2ac' });
  await page.route('**/api/admin/users?page=1&size=20', (route) =>
    apiSuccess(
      route,
      { items: [admin, user] },
      {
        meta: { pagination: { kind: 'page', page: 1, size: 20, totalElements: 2, totalPages: 1 } },
      },
    ),
  );
  await page.route(`**/api/admin/users/${user.id}/status`, (route) => {
    user = account({ id: user.id, status: 'DISABLED', rowVersion: 1 });
    return apiProblem(route, 409, 'USER_VERSION_CONFLICT', '账号状态已变化');
  });
  await page.goto('/admin/users?page=1');
  const search = page.getByRole('searchbox', { name: '查找本页用户名' });
  await search.fill('ali');
  await page.getByRole('button', { name: 'alice 的更多操作' }).click();
  await page.getByRole('menuitem', { name: '停用' }).click();
  const dialog = page.getByRole('dialog', { name: '停用账号 alice' });
  await dialog.getByRole('button', { name: '确认停用' }).click();
  await expect(dialog.getByRole('alert')).toContainText('账号已变化');
  await expect(dialog.getByRole('button', { name: '确认停用' })).toHaveCount(0);
  await dialog.getByRole('button', { name: '刷新列表' }).click();
  await expect(search).toHaveValue('ali');
  await page.getByRole('button', { name: 'alice 的更多操作' }).click();
  await page.getByRole('menuitem', { name: '恢复' }).click();
  await expect(page.getByRole('dialog', { name: '恢复账号 alice' }).getByRole('alert')).toHaveCount(
    0,
  );
});
