import type { BrowserContext, Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';

const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const problemId = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772';
const userId = 'd0e35399-6487-4ac8-8138-8d5bd60eb003';
const secondUserId = 'c8fa9ec9-0709-445c-9e72-185c690e2eba';
const starterCode = 'int main() { return 0; }';
const draftPrefix = 'cherry-oj.code-draft.v2:';
const monacoAsset =
  /\/assets\/(?:monaco|code-editor-runtime|editor\.worker|cpp)-[^/]+\.(?:js|css)$/;

async function success(route: Route, data: object, meta: object = {}) {
  await route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({ data, meta: { requestId, ...meta } }),
  });
}

function session(role: 'USER' | 'ADMIN' = 'USER', id = userId, passwordChangeRequired = false) {
  return {
    authenticated: true,
    user: {
      id,
      username: role === 'ADMIN' ? 'workspace-admin' : 'workspace-user',
      role,
      status: 'ACTIVE',
      passwordChangeRequired,
      createdAt: '2026-09-07T01:00:00Z',
      updatedAt: '2026-09-07T01:00:00Z',
      rowVersion: 0,
    },
  };
}

function problem(source = starterCode) {
  return {
    problemId,
    slug: 'workspace-sum',
    codeMode: 'ACM',
    title: '求和练习：用于验证左右读题与编码的长中文题目标题',
    difficulty: 'EASY',
    tags: ['基础', '输入输出'],
    statementMarkdown: '# 题意\n\n计算两个整数的和。',
    inputDescriptionMarkdown: '输入两个整数 a 和 b。',
    outputDescriptionMarkdown: '输出 a 与 b 的和。',
    constraintsMarkdown: '每个整数的绝对值不超过一千。',
    hintMarkdown: '使用标准输入与标准输出。',
    samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: '一加二等于三。' }],
    allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: source }],
  };
}

async function mockProblem(target: Page | BrowserContext) {
  await target.route('**/api/languages', (route) =>
    success(route, { items: [{ id: 'cpp', displayName: 'C++' }] }),
  );
  await target.route('**/api/problems/workspace-sum/languages', (route) =>
    success(route, { items: problem().allowedLanguages }),
  );
  await target.route('**/api/problems/workspace-sum', (route) => success(route, problem()));
}

function editor(page: Page) {
  return page.getByRole('textbox', { name: /^C\+\+ 代码编辑器/ });
}

async function pressEditorShortcut(page: Page, key: string) {
  // Desktop Chrome fixture advertises Windows even when Playwright runs on macOS.
  // Monaco uses the user agent and CodeMirror uses platform for Cmd/Ctrl.
  const usesMonaco = (await page.locator('.monaco-editor').count()) > 0;
  const modifier = await page.evaluate(
    (monaco) =>
      /Mac|iPhone|iPad|iPod/.test(monaco ? navigator.userAgent : navigator.platform)
        ? 'Meta'
        : 'Control',
    usesMonaco,
  );
  await editor(page).press(`${modifier}+${key}`);
}

async function replaceCode(page: Page, source: string) {
  await expect(editor(page)).toBeVisible();
  if (await page.locator('.monaco-editor .view-lines').isVisible()) {
    await page.locator('.monaco-editor .view-lines').click({ position: { x: 5, y: 5 } });
  } else {
    await editor(page).click();
  }
  await pressEditorShortcut(page, 'a');
  if (source === '') await page.keyboard.press('Backspace');
  else await page.keyboard.insertText(source);
}

async function renderedCode(page: Page) {
  return page.locator('.monaco-editor .view-lines').innerText();
}

async function expectCode(page: Page, source: string) {
  await expect
    .poll(async () => (await renderedCode(page)).replaceAll('\u00a0', ' ').trim())
    .toBe(source.trim());
}

async function draftSources(page: Page, owner = userId) {
  return page.evaluate(
    ({ prefix, owner, problemId }) =>
      Object.entries(localStorage)
        .filter(([key]) => key.startsWith(`${prefix}${owner}:${problemId}:cpp:`))
        .map(([, serialized]) => {
          if (typeof serialized !== 'string') return null;
          const record: unknown = JSON.parse(serialized);
          return typeof record === 'object' && record !== null && 'source' in record
            ? record.source
            : null;
        }),
    { prefix: draftPrefix, owner, problemId },
  );
}

async function expectSaved(page: Page, source: string, owner = userId) {
  await expect.poll(() => draftSources(page, owner)).toContain(source);
  await expect(page.getByText('已保存到本机', { exact: true })).toBeVisible();
}

async function refocusAfterStaleTime(page: Page, nextTime: number) {
  // Query 的真实 focus manager 监听 visibilitychange；只推进时钟和发浏览器事件，
  // 不访问应用的 Query cache 或调用组件内部方法。
  await page.clock.setFixedTime(nextTime);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
}

for (const role of ['USER', 'ADMIN'] as const) {
  test(`${role} can edit and restore drafts without automatically submitting`, async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await mockProblem(page);
    await page.route('**/api/auth/session', (route) => success(route, session(role)));
    await page.goto('/problems/workspace-sum');

    await expect(page.getByRole('heading', { name: '题意' })).toBeVisible();
    await expect(editor(page)).toBeEditable();
    await expectCode(page, starterCode);
    await expect(page.getByRole('link', { name: /登录后.*(答题|编写)/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '运行', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: '提交', exact: true })).toBeEnabled();
    await expect(page.getByRole('tab', { name: '测试用例', exact: true })).toBeVisible();

    const source = 'int answer = 42;';
    await replaceCode(page, source);
    await expectSaved(page, source);
    await page.reload();
    await expectCode(page, source);
    await replaceCode(page, '');
    await expectSaved(page, '');
    await page.reload();
    await expectCode(page, '');

    await pressEditorShortcut(page, 'Enter');
    await editor(page).press('F5');
    await expect(page.getByRole('tab', { name: '测试用例', exact: true })).toBeVisible();
    expect(
      requests.filter((url) => /\/(?:run|submissions?|judge|sandbox|blobs)(?:[/?]|$)/.test(url)),
    ).toEqual([]);
    expect(requests.filter((url) => new URL(url).origin !== new URL(page.url()).origin)).toEqual(
      [],
    );
  });
}

test('a guest reads first, can preview the starter and resumes in the selected language after login', async ({
  page,
}) => {
  const languages = [...problem().allowedLanguages, { id: 'c', displayName: 'C', starterCode: '' }];
  await page.route('**/api/problems/workspace-sum/languages', (route) =>
    success(route, { items: languages }),
  );
  await page.route('**/api/problems/workspace-sum', (route) =>
    success(route, { ...problem(), allowedLanguages: languages }),
  );
  await page.route('**/api/auth/session', (route) => success(route, { authenticated: false }));
  const catalog = { q: '求和', sort: 'UPDATED_DESC', size: 20 };
  await page.goto(
    '/problems/workspace-sum?' +
      new URLSearchParams({ catalog: JSON.stringify(catalog) }).toString(),
  );
  await expect(page.getByRole('heading', { name: '题意' })).toBeVisible();
  const starterTab = page.getByRole('tab', { name: '起始代码' });
  await expect(starterTab).toBeVisible();
  expect(await page.getByRole('article').evaluate((el) => el.clientWidth)).toBeGreaterThan(800);
  await expect(editor(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '提交', exact: true })).toHaveCount(0);
  await starterTab.press('Enter');
  await expectCode(page, starterCode);
  await expect(editor(page)).not.toBeEditable();
  await replaceCode(page, 'this must not replace the starter');
  await expectCode(page, starterCode);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('button', { name: /作答语言$/ }).click();
  await page.getByRole('option', { name: 'C', exact: true }).click();
  await expect(starterTab).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '题意' })).toBeVisible();
  const login = page.getByRole('link', { name: /登录后.*(答题|编写)/ });
  await expect(login).toBeInViewport();
  await login.click();
  await expect(page).toHaveURL(/\/login\?/);
  const loginUrl = new URL(page.url());
  expect(loginUrl.pathname).toBe('/login');
  const destination = new URL(loginUrl.searchParams.get('returnTo') ?? '/', page.url());
  expect(destination.pathname).toBe('/problems/workspace-sum');
  expect(destination.searchParams.get('answerLanguage')).toBe('c');
  expect(JSON.parse(destination.searchParams.get('catalog') ?? '{}')).toEqual(catalog);
  expect(
    await page.evaluate(
      (prefix) => Object.keys(localStorage).filter((key) => key.startsWith(prefix)),
      draftPrefix,
    ),
  ).toEqual([]);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.goto(destination.href);
  await expect(page.getByRole('tab', { name: '代码', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('textbox', { name: /^C 代码编辑器/ })).toBeEditable();
});

test('pending and failed session lookup never claim that the visitor is logged out', async ({
  page,
}) => {
  let releaseSession: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    releaseSession = resolve;
  });
  await mockProblem(page);
  await page.route('**/api/auth/session', async (route) => {
    await pending;
    await route.abort('failed');
  });
  await page.goto('/problems/workspace-sum');
  const codePane = page.getByRole('region', { name: '代码', exact: true });
  await expect(codePane.getByText('正在确认登录状态…', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /登录后.*(答题|编写)/ })).toHaveCount(0);
  releaseSession();
  await expect(codePane.getByText(/(无法|未能).*登录状态|登录状态.*(失败|无法)/)).toBeVisible();
  await expect(page.getByRole('link', { name: /登录后.*(答题|编写)/ })).toHaveCount(0);
  await expect(editor(page)).not.toBeEditable();
  await replaceCode(page, 'this must not replace the starter');
  await expectCode(page, starterCode);
});

test('a password-change-required account receives the password flow before editing', async ({
  page,
}) => {
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session('USER', userId, true)));
  const destination = '/problems/workspace-sum?tab=statement';
  await page.goto(destination);
  const passwordHref = await page.getByRole('link', { name: /修改密码/ }).getAttribute('href');
  const passwordUrl = new URL(passwordHref ?? '/', page.url());
  expect(passwordUrl.pathname).toBe('/account/password');
  expect(passwordUrl.searchParams.get('returnTo')).toBe(destination);
  await expect(editor(page)).not.toBeEditable();
  await replaceCode(page, 'this must not replace the starter');
  await expectCode(page, starterCode);
  await expect(page.getByRole('link', { name: /登录后.*(答题|编写)/ })).toHaveCount(0);
});

test('@core theme, search, undo and narrow-pane switching preserve the same code', async ({
  page,
}) => {
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.goto('/problems/workspace-sum');
  const source = 'int answer = 41;';
  await replaceCode(page, source);
  await expectSaved(page, source);
  const previousScheme = await page.locator('html').getAttribute('data-color-scheme');
  await page.getByRole('button', { name: /^切换到/ }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-color-scheme', previousScheme ?? '');
  await pressEditorShortcut(page, 'z');
  // Monaco may group a typed replacement by word; the meaningful contract is that
  // switching the theme retains undo history and redo restores the complete code.
  await expect
    .poll(async () => (await renderedCode(page)).replaceAll('\u00a0', ' ').trim())
    .not.toBe(source);
  await pressEditorShortcut(page, 'Shift+z');
  await expectCode(page, source);
  await pressEditorShortcut(page, 'f');
  await expect(page.locator('.monaco-editor .find-widget')).toBeVisible();
  await page.keyboard.press('Escape');
  await editor(page).press('Tab');
  await expect(editor(page)).not.toBeFocused();

  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expectCode(page, source);
  await page.getByRole('tab', { name: '题目', exact: true }).click();
  await expect(page.getByRole('heading', { name: '题意' })).toBeVisible();
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expectCode(page, source);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await expect(editor(page)).toBeVisible();
  await expect(page.getByRole('button', { name: '运行', exact: true })).toBeVisible();
});

test('reading uses the full pane with stacked descriptions and sample data', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.goto('/problems/workspace-sum');
  const article = page.getByRole('article');
  const divider = page.getByRole('separator', { name: '调整题目与代码的宽度' });
  await expect(divider).toHaveAttribute('aria-valuenow', '48');
  await expect(article.getByRole('heading', { name: '输入说明' })).toBeVisible();
  await expect(article.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '快速跳转', exact: true })).toHaveCount(0);
  const sample = article.getByRole('region', { name: '样例 1', exact: true });
  const bounds = (element: Element) => {
    const { top, bottom, left, width } = element.getBoundingClientRect();
    return { top, bottom, left, width };
  };
  const description = await article.getByText('输入两个整数 a 和 b。').evaluate(bounds);
  const output = await article.getByText('输出 a 与 b 的和。').evaluate(bounds);
  const sampleInput = await sample.getByText('1 2', { exact: true }).evaluate(bounds);
  const sampleOutput = await sample.getByText('3', { exact: true }).evaluate(bounds);
  for (const [above, below] of [
    [description, output],
    [sampleInput, sampleOutput],
  ] as const) {
    expect(below.top).toBeGreaterThan(above.bottom);
    expect(below.left).toBeCloseTo(above.left, 0);
  }
  expect(description.width).toBeGreaterThan(600);
  await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await page.reload();
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await expect
    .poll(() => article.getByText('输入两个整数 a 和 b。').evaluate((el) => el.clientWidth))
    .toBeGreaterThan(description.width);
  await divider.dblclick();
  await expect(divider).toHaveAttribute('aria-valuenow', '48');
});

test('an empty starter keeps results readable and explains disabled actions without moving cases', async ({
  page,
}) => {
  const empty = problem('');
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.route('**/api/problems/workspace-sum', (route) => success(route, empty));
  await page.route('**/api/problems/workspace-sum/languages', (route) =>
    success(route, { items: empty.allowedLanguages }),
  );
  await page.goto('/problems/workspace-sum');
  await expect(editor(page)).toBeVisible();
  await expect(page.getByText('起始代码', { exact: true })).toHaveCount(0);
  const run = page.getByRole('button', { name: '运行', exact: true });
  const submit = page.getByRole('button', { name: '提交', exact: true });
  for (const action of [run, submit]) {
    await expect(action).toBeDisabled();
    await expect(action).toHaveAccessibleDescription('请先编写代码。');
  }
  const cases = page.getByRole('group', { name: '选择测试用例' });
  const top = () => cases.evaluate((group) => group.getBoundingClientRect().top);
  const initialTop = await top();
  await replaceCode(page, 'int main() {}');
  await expect(run).toBeEnabled();
  await expect(submit).toBeEnabled();
  await expect.poll(top).toBe(initialTop);
  await replaceCode(page, '');
  await expect(submit).toBeDisabled();
  await page.getByRole('tab', { name: '提交结果' }).click();
  await expect(page.getByText('暂无提交结果')).toBeVisible();
});

test('focus mode and phone layout preserve the editor and current test input', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.goto('/problems/workspace-sum');
  await replaceCode(page, 'int stillEditing = 24;');
  const editorHost = page.locator('[data-slot="code-editor-host"]');
  await editorHost.evaluate((element) => element.setAttribute('data-test-session', 'original'));
  await page.getByRole('button', { name: '自定义', exact: true }).click();
  const input = page.getByRole('textbox', { name: '自定义输入数据' });
  await input.fill('4 -2');

  await page.getByRole('button', { name: '专注编辑', exact: true }).click();
  await expect(page.getByRole('region', { name: '题目', exact: true })).toBeHidden();
  await expect(editorHost).toHaveAttribute('data-test-session', 'original');
  await expect(input).toHaveText('4 -2');
  await page.getByRole('button', { name: '显示题面', exact: true }).click();
  await expect(page.getByRole('region', { name: '题目', exact: true })).toBeVisible();

  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  const testTab = page.getByRole('tab', { name: '测试', exact: true });
  await testTab.press('Enter');
  await expect(testTab).toHaveAttribute('aria-selected', 'true');
  const returnToCode = page.getByRole('tab', { name: '代码', exact: true });
  await expect(editor(page)).toBeHidden();
  await expect(input).toBeInViewport();
  await expect(input).toHaveText('4 -2');
  await returnToCode.press('Enter');
  await expect(returnToCode).toBeFocused();
  await expect(editor(page)).toBeVisible();
  await expect(editorHost).toHaveAttribute('data-test-session', 'original');
  await expectCode(page, 'int stillEditing = 24;');
});

test('a collapsed desktop console gives space to code and reopens when run from the editor', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.route('**/api/auth/csrf', (route) =>
    success(route, { token: 'test-csrf-token-0123456789', headerName: 'X-CSRF-Token' }),
  );
  const runInputs: string[] = [];
  await page.route('**/api/custom-runs', async (route) => {
    const { inputText } = route.request().postDataJSON() as { inputText: string };
    runInputs.push(inputText);
    await success(route, {
      problemId,
      languageId: 'cpp',
      status: 'COMPLETED',
      cpuNs: 1000000,
      memoryBytes: 4096,
      stdout: { text: '3\n', capturedBytes: 2, truncated: false },
      stderr: { text: '', capturedBytes: 0, truncated: false },
      effectiveLimits: { cpuNs: 1000000000, memoryBytes: 268435456, clockNs: 3000000000 },
    });
  });
  await page.goto('/problems/workspace-sum');
  await replaceCode(page, 'int consoleDraft = 3;');
  const editorHost = page.locator('[data-slot="code-editor-host"]');
  const originalHeight = (await editorHost.boundingBox())?.height ?? 0;
  await page.getByRole('button', { name: '自定义', exact: true }).click();
  const input = page.getByRole('textbox', { name: '自定义输入数据', exact: true });
  await input.fill('4 -1');
  await page.getByRole('button', { name: /^运行范围/ }).click();
  await page.getByRole('menuitemradio', { name: /^全部样例/ }).click();

  await page.getByRole('button', { name: '收起测试区', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: '展开测试区', exact: true })).toBeFocused();
  await expect(input).toBeHidden();
  await expect(page.getByRole('button', { name: '运行', exact: true })).toBeVisible();
  await expect
    .poll(async () => (await editorHost.boundingBox())?.height ?? 0)
    .toBeGreaterThan(originalHeight + 40);

  await pressEditorShortcut(page, 'Enter');
  await expect(page.getByRole('button', { name: '收起测试区', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '运行结果', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible();
  expect(runInputs).toEqual(['1 2', '4 -1']);
  await page.getByRole('tab', { name: '测试用例', exact: true }).click();
  await page.getByRole('button', { name: '自定义', exact: true }).click();
  await expect(input).toHaveText('4 -1');
  await expectCode(page, 'int consoleDraft = 3;');
});

test('a touch phone uses the lightweight editor and keeps its draft between panes', async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await mockProblem(context);
    await context.route('**/api/auth/session', (route) => success(route, session()));
    const page = await context.newPage();
    const monacoRequests: string[] = [];
    page.on('request', (request) => {
      if (monacoAsset.test(new URL(request.url()).pathname)) monacoRequests.push(request.url());
    });
    await page.goto('/problems/workspace-sum');
    await page.getByRole('tab', { name: '代码', exact: true }).click();
    await expect(page.locator('.cm-editor').filter({ has: editor(page) })).toBeVisible();
    await expect(page.locator('.monaco-editor')).toHaveCount(0);
    const source = 'int mobileAnswer = 3;';
    await replaceCode(page, source);
    await expectSaved(page, source);
    await page.getByRole('tab', { name: '题目', exact: true }).click();
    await page.getByRole('tab', { name: '代码', exact: true }).click();
    await expect(editor(page)).toHaveText(source);
    await page.reload();
    await page.getByRole('tab', { name: '代码', exact: true }).click();
    await expect(editor(page)).toHaveText(source);
    expect(monacoRequests).toEqual([]);
  } finally {
    await context.close();
  }
});

test('a core-mode problem is answered in the same editor, starting from its starter code', async ({
  page,
}) => {
  const coreStarter = 'class Solution {\npublic:\n    int add(int a, int b) {\n    }\n};';
  await page.route('**/api/problems/workspace-sum/languages', (route) =>
    success(route, { items: problem(coreStarter).allowedLanguages }),
  );
  await page.route('**/api/problems/workspace-sum', (route) =>
    success(route, { ...problem(coreStarter), codeMode: 'CORE' }),
  );
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.goto('/problems/workspace-sum');

  await expect(page.getByRole('list', { name: '题目属性' }).getByText('核心代码')).toBeVisible();
  await expect(page.getByText('当前页面暂不支持此题目的语言。')).toHaveCount(0);
  await expectCode(page, coreStarter);
  const source = 'struct Solution { int add(int a, int b) { return a + b; } };';
  await replaceCode(page, source);
  await expectSaved(page, source);
});

test('an administrator edit to the problem never replaces an open buffer', async ({ page }) => {
  let currentProblem = problem();
  await page.route('**/api/problems/workspace-sum/languages', (route) =>
    success(route, { items: currentProblem.allowedLanguages }),
  );
  await page.route('**/api/problems/workspace-sum', (route) => success(route, currentProblem));
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.goto('/problems/workspace-sum');
  const source = 'int myAnswer = 7;';
  await replaceCode(page, source);
  await expectSaved(page, source);

  // 题目没有版本：管理员改了题目，刷新后看到新题面；正在编辑的代码和草稿不动。
  currentProblem = problem('int main() { return 2; }');
  await refocusAfterStaleTime(page, Date.now() + 60_000);
  await expectCode(page, source);
  await expect(page.getByRole('button', { name: '打开新版本' })).toHaveCount(0);
  expect(await draftSources(page)).toContain(source);
});

test('@core session expiry hides the previous account draft and a different account starts independently', async ({
  page,
}) => {
  let currentSession: object = session();
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, currentSession));
  await page.goto('/problems/workspace-sum');
  const source = 'int privateAnswer = 23;';
  await replaceCode(page, source);
  await expectSaved(page, source);
  const now = Date.now();

  currentSession = { authenticated: false };
  await refocusAfterStaleTime(page, now + 60_000);
  await expect(page.getByRole('link', { name: /登录后.*(答题|编写)/ })).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
  await page.getByRole('tab', { name: '起始代码' }).click();
  await expectCode(page, starterCode);
  await expect(editor(page)).not.toBeEditable();
  await replaceCode(page, 'this must not replace the starter');
  await expectCode(page, starterCode);
  expect(await draftSources(page)).toContain(source);

  currentSession = session('USER', secondUserId);
  await refocusAfterStaleTime(page, now + 120_000);
  await expect(editor(page)).toBeEditable();
  await expectCode(page, starterCode);
  await replaceCode(page, 'int secondAccountAnswer = 24;');
  await expectSaved(page, 'int secondAccountAnswer = 24;', secondUserId);

  currentSession = session();
  await refocusAfterStaleTime(page, now + 180_000);
  await expectCode(page, source);
});

test('reloading after a failed editor chunk restores saved code and starts a local worker', async ({
  page,
}) => {
  let rejectEditorChunk = false;
  const workerUrls: string[] = [];
  page.on('worker', (worker) => workerUrls.push(worker.url()));
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.route(/\/assets\/code-editor-runtime-[^/]+\.js(?:\?.*)?$/, async (route) => {
    if (rejectEditorChunk) await route.abort('failed');
    else await route.continue();
  });
  await page.goto('/problems/workspace-sum');
  const source = 'int answer = 42;';
  await replaceCode(page, source);
  await expectSaved(page, source);
  rejectEditorChunk = true;
  await page.reload();
  await expect(page.getByRole('button', { name: '刷新页面重试' })).toBeVisible();
  expect(await draftSources(page)).toContain(source);
  rejectEditorChunk = false;
  await page.getByRole('button', { name: '刷新页面重试' }).click();
  await expectCode(page, source);
  await editor(page).press('Control+Space');
  await expect.poll(() => workerUrls.length).toBeGreaterThan(0);
  expect(workerUrls.every((url) => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
});

test('restoring starter code requires a decision and preserves the draft when cancelled', async ({
  page,
}) => {
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.goto('/problems/workspace-sum');
  const source = 'int keepUntilConfirmed = 99;';
  await replaceCode(page, source);
  await expectSaved(page, source);
  await page.getByRole('button', { name: '代码操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '恢复起始代码', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '恢复起始代码？' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expectCode(page, source);
  await page.getByRole('button', { name: '代码操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '恢复起始代码', exact: true }).click();
  await dialog.getByRole('button', { name: '确认恢复', exact: true }).click();
  await expectCode(page, starterCode);
  await expectSaved(page, starterCode);
  await page.reload();
  await expectCode(page, starterCode);
});

async function blockStorageWrites(page: Page, keyPrefix: string) {
  await page.addInitScript((prefix) => {
    // The fault injector restores the original Storage receiver with call(this, ...).
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const originalWrite = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith(prefix) && !sessionStorage.getItem('storage-restored'))
        throw new DOMException('Storage quota test', 'QuotaExceededError');
      originalWrite.call(this, key, value);
    };
  }, keyPrefix);
}

test('storage failure leaves code available and protects navigation until it is saved', async ({
  page,
}) => {
  await blockStorageWrites(page, draftPrefix);
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.goto('/problems/workspace-sum');
  const source = 'int unsavedButAvailable = 11;';
  await replaceCode(page, source);
  await expect(page.getByText('保存失败，请复制备份', { exact: true })).toBeVisible();
  await expectCode(page, source);
  await expect(page.getByText('已保存到本机', { exact: true })).toHaveCount(0);
  expect(await draftSources(page)).toEqual([]);
  await page.getByRole('link', { name: '题库', exact: true }).last().click();
  const dialog = page.getByRole('dialog', { name: '代码还未保存到本机' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '返回编辑', exact: true }).click();
  await expect(page).toHaveURL(/\/problems\/workspace-sum$/);
  await expectCode(page, source);
  await expect(page.getByRole('button', { name: '复制代码', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '代码操作', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '下载代码', exact: true })).toBeVisible();
});

test('the public library loads editors only when opening a coding workspace', async ({ page }) => {
  const editorRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (monacoAsset.test(path) || /\/assets\/(?:text-editor|codemirror|tiptap)-/.test(path)) {
      editorRequests.push(path);
    }
  });
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.route('**/api/problems?**', (route) =>
    success(
      route,
      { items: [] },
      {
        pagination: { kind: 'cursor', nextCursor: null, hasMore: false },
      },
    ),
  );
  await page.goto('/problems?sort=UPDATED_DESC&size=20');
  await expect(page.getByText('题库还没有公开题目')).toBeVisible();
  expect(editorRequests).toEqual([]);

  await page.goto('/problems/workspace-sum');
  await expect(editor(page)).toBeEditable();
  expect(editorRequests.some((path) => path.startsWith('/assets/monaco-'))).toBe(true);
  expect(editorRequests.some((path) => path.startsWith('/assets/tiptap-'))).toBe(false);
});

test('a 200-percent equivalent desktop viewport keeps editing and lower controls reachable', async ({
  browser,
}) => {
  // A 1280 × 720 desktop at 200% zoom has a 640 × 360 CSS viewport. This models
  // that layout with DPR 2; it does not change the browser's actual zoom setting.
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 640, height: 360 },
    deviceScaleFactor: 2,
    hasTouch: false,
    isMobile: false,
  });
  try {
    await mockProblem(context);
    await context.route('**/api/auth/session', (route) => success(route, session()));
    const page = await context.newPage();
    await page.goto('/problems/workspace-sum');
    await page.getByRole('tab', { name: '代码', exact: true }).click();
    await expect(editor(page)).toBeInViewport({ ratio: 1 });
    await expect(editor(page)).toBeEditable();
    const lineHeight = await page
      .locator('.monaco-editor .view-line')
      .first()
      .evaluate((line) => line.getBoundingClientRect().height);
    // Being focusable is insufficient when stacked toolbars leave only half a
    // line: retain room to read multiple lines and scroll the surrounding pane.
    await expect
      .poll(
        async () =>
          (await page.locator('[data-slot="code-editor-host"]').boundingBox())?.height ?? 0,
      )
      .toBeGreaterThanOrEqual(lineHeight * 3);
    const source = 'int zoomedAnswer = 200;';
    await replaceCode(page, source);
    await expectSaved(page, source);
    await expectCode(page, source);
    // 保存状态在代码区顶部的工具行里，与语言同一行。
    await expect(page.getByText('已保存到本机', { exact: true })).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: '/tmp/cherry-problem-workspace-visual/zoom-equivalent-editor.png',
    });

    // Wheel near the pane edge rather than programmatically scrolling hidden
    // containers: footer actions must be reachable by the user as well.
    const pane = page.getByRole('tabpanel', { name: '代码', exact: true });
    const box = await pane.boundingBox();
    if (!box) throw new Error('The code pane has no visible layout box.');
    await page.mouse.move(box.x + box.width - 4, Math.min(box.y + 8, 348));
    await expect(async () => {
      await page.mouse.wheel(0, 240);
      await expect(page.getByRole('button', { name: '提交', exact: true })).toBeInViewport({
        ratio: 1,
        timeout: 250,
      });
    }).toPass({ timeout: 5000 });
    await expect(page.getByRole('button', { name: '运行', exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await page.screenshot({ path: '/tmp/cherry-problem-workspace-visual/zoom-equivalent.png' });
  } finally {
    await context.close();
  }
});

const submissionId = '01a079c1-c530-7962-a5ad-f09adb0a0261';
function submission(status: 'PENDING' | 'DONE' = 'DONE') {
  return {
    id: submissionId,
    problemId,
    problemTitle: '求和练习',
    languageId: 'cpp',
    status,
    createdAt: '2026-09-07T01:00:00Z',
    ...(status === 'DONE'
      ? {
          verdict: 'WA',
          cpuNs: 1230000,
          memoryBytes: 1024,
          passedTestcaseCount: 1,
          executedTestcaseCount: 2,
          testcaseCount: 3,
        }
      : {}),
  };
}
async function missingSubmission(route: Route) {
  await route.fulfill({
    status: 404,
    contentType: 'application/problem+json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({
      type: 'about:blank',
      title: '提交不存在',
      status: 404,
      code: 'SUBMISSION_NOT_FOUND',
      meta: { requestId },
    }),
  });
}
async function submissionSetup(page: Page) {
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.route('**/api/auth/csrf', (route) =>
    success(route, { token: 'test-csrf-token-long-enough', headerName: 'X-CSRF-Token' }),
  );
  await page.route('**/api/submission-requests/*', missingSubmission);
}

test('a short workspace reveals the selected panel without replacing the saved split', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1152, height: 470 });
  await page.addInitScript(() => localStorage.setItem('cherry-oj.problem-split.rows', '0.85'));
  await submissionSetup(page);
  await page.route(`**/api/submissions/${submissionId}`, (route) => success(route, submission()));
  await page.goto(`/problems/workspace-sum?submissionId=${submissionId}`);
  const verdict = page.getByText('WA · 答案错误', { exact: true });
  const tests = page.getByRole('tab', { name: '测试用例' });
  const cases = page.getByRole('group', { name: '选择测试用例' });
  const divider = page.getByRole('separator', { name: '调整代码与测试区的高度' });
  const preference = () =>
    page.evaluate(() => localStorage.getItem('cherry-oj.problem-split.rows'));
  await expect(verdict).toBeInViewport({ ratio: 1 });
  await tests.click();
  await expect(cases).toBeInViewport({ ratio: 1 });
  await expect(
    page.locator('[data-console]').getByText('预期输出', { exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: '放大测试区' }).click();
  await expect(editor(page)).toBeHidden();
  await page.getByRole('button', { name: '还原测试区' }).click();
  await expect(editor(page)).toBeVisible();
  expect(await preference()).toBe('0.85');

  await divider.press('End');
  await expect(cases).toBeHidden();
  await expect(page.getByRole('button', { name: '展开测试区' })).toBeFocused();
  await tests.press('Enter');
  await expect(cases).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1152, height: 370 });
  await expect(page.getByRole('button', { name: '返回代码' })).toBeInViewport();
  await expect(editor(page)).toBeHidden();
  await tests.press('Escape');
  await expect(editor(page)).toBeFocused();
  await expect(cases).toBeHidden();
  await page.getByRole('tab', { name: '提交结果' }).click();
  await expect(verdict).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: '返回代码' }).click();
  await expectCode(page, starterCode);
  expect(await preference()).toBe('0.85');

  await page.setViewportSize({ width: 1152, height: 720 });
  await tests.click();
  await divider.dblclick();
  await expect(divider).toHaveAttribute('aria-valuenow', '62');
  expect(await preference()).toBeNull();
  await page.getByRole('tab', { name: '提交结果' }).click();
  await replaceCode(page, 'int working = 42;');
  await page.setViewportSize({ width: 1152, height: 370 });
  await expect(page.getByRole('button', { name: '展开测试区' })).toBeInViewport();
  await expect(editor(page)).toBeFocused();
  await expectCode(page, 'int working = 42;');
});

test('@core a keyboard submission on a very short screen lets you return to the same code', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1152, height: 370 });
  await submissionSetup(page);
  await page.route('**/api/submissions', (route) => success(route, submission('PENDING')));
  await page.route(`**/api/submissions/${submissionId}`, (route) => success(route, submission()));
  await page.goto('/problems/workspace-sum');
  await replaceCode(page, 'int count = 7;');
  await expect(page.getByRole('button', { name: '展开测试区' })).toBeInViewport();
  await pressEditorShortcut(page, 'Shift+Enter');
  await expect(page.getByText('WA · 答案错误', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('tab', { name: '提交结果' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor(page)).toBeFocused();
  await expectCode(page, 'int count = 7;');
});

test('reading the statement never runs or submits the mounted editor, even with a valid draft', async ({
  page,
}) => {
  await submissionSetup(page);
  const posts: string[] = [];
  await page.route('**/api/custom-runs', (route) => {
    posts.push('run');
    return route.abort();
  });
  await page.route('**/api/submissions', (route) => {
    posts.push('submit');
    return success(route, submission('PENDING'));
  });
  await page.route(`**/api/submissions/${submissionId}`, (route) => success(route, submission()));
  await page.goto('/problems/workspace-sum');
  await expectCode(page, starterCode);

  const reading = page.getByRole('tab', { name: '题目描述', exact: true });
  const submit = page.getByRole('button', { name: '提交', exact: true });
  await expect(submit).toBeEnabled();
  await reading.press('Control+Enter');
  await reading.press('Control+Shift+Enter');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(submit).toBeHidden();
  const phoneReading = page.getByRole('tab', { name: '题目', exact: true });
  await phoneReading.press('Meta+Enter');
  await phoneReading.press('Meta+Shift+Enter');
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expect(page.getByRole('tab', { name: '测试用例' })).toBeHidden();
  await expect(submit).toBeEnabled();
  expect(posts).toEqual([]);

  await pressEditorShortcut(page, 'Shift+Enter');
  await expect(page.getByText('WA · 答案错误', { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '测试', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expectCode(page, starterCode);
  expect(posts).toEqual(['submit']);
});

test('a failed recovery write is announced beside submit, even when collapsed, and retry sends once', async ({
  page,
}) => {
  await submissionSetup(page);
  await blockStorageWrites(page, 'cherry-oj.submission.v2:');
  const posts: unknown[] = [];
  await page.route('**/api/submissions', (route) => {
    posts.push(route.request().postDataJSON());
    return success(route, submission('PENDING'));
  });
  await page.route(`**/api/submissions/${submissionId}`, (route) => success(route, submission()));
  await page.goto('/problems/workspace-sum');
  const source = 'int answer = 3;';
  await replaceCode(page, source);
  await page.getByRole('button', { name: '自定义', exact: true }).click();
  const input = page.getByRole('textbox', { name: '自定义输入数据' });
  await input.fill('4 -1');
  const submit = page.getByRole('button', { name: '提交', exact: true });
  const error = page.getByRole('status').filter({ hasText: '无法保存提交恢复记录，尚未发送' });
  await submit.click();
  await expect(error).toBeInViewport();
  await expect(submit).toHaveAccessibleDescription(/尚未发送/);
  await expect(input).toHaveText('4 -1');
  await page.getByRole('button', { name: '收起测试区', exact: true }).click();
  await expect(input).toBeHidden();
  await expect(error).toBeInViewport();
  expect(posts).toEqual([]);

  await page.evaluate(() => sessionStorage.setItem('storage-restored', 'true'));
  await pressEditorShortcut(page, 'Shift+Enter');
  await expect(error).toHaveCount(0);
  await expect(page.getByText('WA · 答案错误', { exact: true })).toBeVisible();
  expect(posts).toEqual([{ problemId, languageId: 'cpp', source }]);
  await page.getByRole('tab', { name: '测试用例', exact: true }).click();
  await expect(input).toHaveText('4 -1');
});

test('an unreadable recovery record blocks only submission and explains why in every tab', async ({
  page,
}) => {
  await submissionSetup(page);
  const key = `cherry-oj.submission.v2:${userId}:${problemId}:cpp`;
  await page.goto('/problems/workspace-sum');
  await page.evaluate((key) => localStorage.setItem(key, '{}'), key);
  await page.reload();
  const submit = page.getByRole('button', { name: '提交', exact: true });
  const error = page.getByRole('status').filter({ hasText: '无法读取本机提交恢复记录' });
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAccessibleDescription(/无法读取本机提交恢复记录/);
  await expect(page.getByRole('button', { name: '运行', exact: true })).toBeEnabled();
  for (const name of ['测试用例', '运行结果', '提交结果']) {
    await page.getByRole('tab', { name, exact: true }).click();
    await expect(error).toBeInViewport();
  }
  await page.evaluate((key) => localStorage.removeItem(key), key);
  await page.reload();
  await expect(submit).toBeEnabled();
  await expect(error).toHaveCount(0);
});

test('submitting after leaving mobile history restores the new result on refresh', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await submissionSetup(page);
  let sent = 0;
  await page.route('**/api/submissions?**', (route) =>
    success(route, [], {
      pagination: { kind: 'page', page: 1, size: 20, totalElements: 0, totalPages: 0 },
    }),
  );
  await page.route('**/api/submissions', (route) => {
    sent++;
    return success(route, submission('PENDING'));
  });
  await page.route(`**/api/submissions/${submissionId}`, (route) => success(route, submission()));
  await page.goto('/problems/workspace-sum?tab=submissions&historyVerdict=AC');
  const history = page.getByRole('tab', { name: '提交记录', exact: true });
  await expect(history).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expectCode(page, starterCode);
  await page.getByRole('button', { name: '提交', exact: true }).click();
  const result = page.getByRole('region', { name: '本次提交结果' });
  await expect(result).toContainText('WA · 答案错误');
  await page.reload();
  await expect(result).toBeInViewport();
  await expect(page.getByRole('tab', { name: '测试', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await history.click();
  await expect(history).toHaveAttribute('aria-selected', 'true');
  expect(new URL(page.url()).searchParams.get('historyVerdict')).toBe('AC');
  expect(sent).toBe(1);
});

test('formal submission freezes code, restores a result on refresh, and stops at DONE', async ({
  page,
}) => {
  await submissionSetup(page);
  const posts: { key: string | undefined; body: unknown }[] = [];
  let reads = 0;
  await page.route('**/api/submissions', async (route) => {
    posts.push({
      key: route.request().headers()['idempotency-key'],
      body: route.request().postDataJSON() as unknown,
    });
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      headers: { 'X-Request-Id': requestId, Location: `/api/submissions/${submissionId}` },
      body: JSON.stringify({ data: submission('PENDING'), meta: { requestId } }),
    });
  });
  await page.route(`**/api/submissions/${submissionId}`, (route) => {
    reads++;
    return success(route, submission());
  });
  await page.goto('/problems/workspace-sum');
  await replaceCode(page, 'int answer = 42;');
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.getByText('WA · 答案错误', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`submissionId=${submissionId}`));
  expect(posts).toHaveLength(1);
  expect(posts[0]?.body).toEqual({
    problemId,
    languageId: 'cpp',
    source: 'int answer = 42;',
  });
  await replaceCode(page, 'int answer = 99;');
  await expectSaved(page, 'int answer = 99;');
  await expect(page.getByText('代码已修改，当前版本尚未提交')).toBeVisible();
  await page.reload();
  await expect(page.getByText('通过 1 / 3', { exact: true })).toBeVisible();
  await expectCode(page, 'int answer = 99;');
  await expect(page.getByText('代码已修改，当前版本尚未提交')).toBeVisible();
  expect(posts).toHaveLength(1);
  const doneReads = reads;
  await page.waitForTimeout(2400);
  expect(reads).toBe(doneReads);
  for (let theme = 0; theme < 2; theme++) {
    const scheme = await page.locator('html').getAttribute('data-color-scheme');
    await page.screenshot({ path: `/tmp/e2e-visual/result-${scheme}.png` });
    await page.getByRole('button', { name: /^切换到/ }).click();
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('tab', { name: '测试', exact: true }).click();
  await expect(page.getByRole('tab', { name: '提交结果', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('region', { name: '本次提交结果' })).toBeInViewport();
  await expect(page.getByText('WA · 答案错误', { exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await page.screenshot({ path: '/tmp/e2e-visual/result-narrow-forced.png' });
});

test('a lost response survives a problem edit and retries the original code and key', async ({
  page,
}) => {
  await submissionSetup(page);
  const posts: { key: string | undefined; body: unknown }[] = [];
  await page.route('**/api/submissions', async (route) => {
    posts.push({
      key: route.request().headers()['idempotency-key'],
      body: route.request().postDataJSON() as unknown,
    });
    if (posts.length === 1) return route.abort('failed');
    return success(route, submission());
  });
  await page.route(`**/api/submissions/${submissionId}`, (route) => success(route, submission()));
  await page.goto('/problems/workspace-sum');
  await replaceCode(page, 'int original = 1;');
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.getByRole('button', { name: '用原代码重试同一次提交' })).toBeEnabled();
  await replaceCode(page, 'int edited = 2;');
  await expectSaved(page, 'int edited = 2;');
  await page.route('**/api/problems/workspace-sum', (route) =>
    success(route, problem('int main() { return 3; }')),
  );
  await page.reload();
  await expect(page.getByRole('button', { name: '用原代码重试同一次提交' })).toBeEnabled();
  expect(posts).toHaveLength(1);
  await page.getByRole('button', { name: '用原代码重试同一次提交' }).click();
  await expect(page.getByText('WA · 答案错误', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts[1]).toEqual(posts[0]);
  // 题目没有版本：本机草稿按题目保存，刷新后仍是用户改过的代码，而不是新的起始代码。
  await expectCode(page, 'int edited = 2;');
});

test('a request the server never accepted does not lock the submit button', async ({ page }) => {
  await submissionSetup(page);
  const posts: { key: string | undefined; body: unknown }[] = [];
  await page.route('**/api/submissions', async (route) => {
    posts.push({
      key: route.request().headers()['idempotency-key'],
      body: route.request().postDataJSON() as unknown,
    });
    if (posts.length <= 2) return route.abort('failed');
    return success(route, submission());
  });
  await page.route(`**/api/submissions/${submissionId}`, (route) => success(route, submission()));
  await page.goto('/problems/workspace-sum');
  await replaceCode(page, 'int original = 1;');
  const submitButton = page.getByRole('button', { name: '提交', exact: true });
  await submitButton.click();
  // 按幂等键查不到（404）：服务端没受理过，提示可以重新提交，提交按钮不再锁住。
  await expect(page.getByText('上次提交没有被服务端受理')).toBeVisible();
  await expect(submitButton).toBeEnabled();
  // 代码没改：沿用原来的幂等键重发，原请求即便迟到也不会重复受理。
  await submitButton.click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toEqual(posts[0]);
  // 代码改了：提交新代码、换新的幂等键。
  await expect(submitButton).toBeEnabled();
  await replaceCode(page, 'int edited = 2;');
  await submitButton.click();
  await expect(page.getByText('WA · 答案错误', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]?.key).not.toBe(posts[0]?.key);
  expect(posts[2]?.body).toMatchObject({ source: 'int edited = 2;' });
});

test('@core CSRF refresh keeps the editor owner precondition after another tab switches account', async ({
  page,
}) => {
  await submissionSetup(page);
  let posts = 0;
  await page.route('**/api/submissions', async (route) => {
    posts++;
    expect(route.request().headers()['x-expected-user-id']).toBe(userId);
    const csrf = posts === 1;
    await route.fulfill({
      status: csrf ? 403 : 409,
      contentType: 'application/problem+json',
      headers: { 'X-Request-Id': requestId },
      body: JSON.stringify({
        type: 'about:blank',
        status: csrf ? 403 : 409,
        code: csrf ? 'CSRF_REJECTED' : 'SESSION_CHANGED',
        title: csrf ? 'CSRF 已过期' : '登录账号已切换',
        detail: csrf ? '请刷新 CSRF' : '当前登录账号与编辑器所属账号不同。',
        meta: { requestId },
      }),
    });
  });
  await page.goto('/problems/workspace-sum');
  await expectCode(page, starterCode);
  // The server session now belongs to B while this editor still displays A's buffer.
  await page.route('**/api/auth/session', (route) => success(route, session('USER', secondUserId)));
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.getByText(/当前登录账号与编辑器所属账号不同。/)).toBeVisible();
  expect(posts).toBe(2);
  await expect(page).not.toHaveURL(/submissionId=/);
});

test('the phone statement scrolls without chapter buttons and copies sample whitespace exactly', async ({
  page,
}) => {
  const input = '10 '.repeat(80) + '0  \t\n';
  const loggedOut = { authenticated: false };
  await page.setViewportSize({ width: 320, height: 720 });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, loggedOut));
  await page.route('**/api/problems/workspace-sum', (route) =>
    success(route, {
      ...problem(),
      samples: [
        { ordinal: 1, input: '', output: '0', explanationMarkdown: '本例没有输入。' },
        { ordinal: 2, input, output: '0', explanationMarkdown: null },
      ],
    }),
  );
  await page.goto('/problems/workspace-sum');
  const statementTab = page.getByRole('tab', { name: '题目描述', exact: true });
  await expect(statementTab).toBeInViewport();
  await expect(page.getByRole('navigation', { name: '题面章节' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '快速跳转', exact: true })).toHaveCount(0);
  const initialScroll = await page.evaluate(() => window.scrollY);
  const emptySample = page.getByRole('region', { name: '样例 1', exact: true });
  await expect(emptySample.getByText('空输入', { exact: true })).toBeVisible();
  await expect(emptySample.getByText('本例没有输入。')).toBeVisible();
  const second = page.getByRole('region', { name: '样例 2', exact: true });
  await second.scrollIntoViewIfNeeded();
  expect(
    await second
      .locator('pre')
      .first()
      .evaluate((el) => el.scrollWidth > el.clientWidth),
  ).toBe(true);
  const panel = page.getByRole('tabpanel', { name: '题目描述' });
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0);
  const copyInput = page.getByRole('button', { name: '复制样例 2 输入', exact: true });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  await copyInput.click();
  await expect(page.getByRole('tooltip')).toHaveText('复制失败，请手动选择复制');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await page.evaluate(() => Reflect.deleteProperty(navigator, 'clipboard'));
  await copyInput.press('Enter');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(input);
  await expect(statementTab).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(initialScroll);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
});

test('reading a sample brings its test into view without running code or losing custom input', async ({
  page,
}) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') writes.push(request.url());
  });
  await mockProblem(page);
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.route('**/api/problems/workspace-sum', (route) =>
    success(route, {
      ...problem(),
      samples: [
        ...problem().samples,
        { ordinal: 2, input: '3 4', output: '7', explanationMarkdown: null },
      ],
    }),
  );
  await page.goto('/problems/workspace-sum');
  await expectCode(page, starterCode);
  await page.getByRole('button', { name: '自定义', exact: true }).click();
  const input = page.getByRole('textbox', { name: '自定义输入数据' });
  await input.fill('8 9');
  await page.getByRole('button', { name: '收起测试区' }).click();
  await page.getByRole('button', { name: '在测试区查看样例 2' }).press('Enter');
  const second = page.getByRole('button', { name: '样例 2', exact: true });
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '运行范围，仅样例 2' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('tab', { name: '题目', exact: true }).click();
  await page.getByRole('button', { name: '在测试区查看样例 1' }).click();
  await expect(page.getByRole('button', { name: '样例 1', exact: true })).toBeFocused();
  await expect(page.getByRole('tab', { name: '测试', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('button', { name: '运行范围，仅样例 1' })).toBeInViewport();
  await page.getByRole('button', { name: '自定义', exact: true }).click();
  await expect(input).toHaveText('8 9');
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expectCode(page, starterCode);
  expect(writes).toEqual([]);
});
