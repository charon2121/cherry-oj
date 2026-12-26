import { expect, type Page, type Route, test } from '@playwright/test';
const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const problemId = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772';
const userId = 'd0e35399-6487-4ac8-8138-8d5bd60eb003';
const starterCode = 'int main() { return 0; }';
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

const result = {
  problemId,
  languageId: 'cpp',
  status: 'COMPLETED',
  cpuNs: 1000000,
  memoryBytes: 4096,
  stdout: { text: '3\n', capturedBytes: 2, truncated: false },
  stderr: { text: 'debug\n', capturedBytes: 6, truncated: false },
  effectiveLimits: { cpuNs: 1000000000, memoryBytes: 268435456, clockNs: 3000000000 },
};
async function setup(page: Page, data = problem()) {
  await page.route('**/api/auth/session', (route) => success(route, session()));
  await page.route('**/api/auth/csrf', (route) =>
    success(route, { token: 'test-csrf-token-0123456789', headerName: 'X-CSRF-Token' }),
  );
  await page.route('**/api/problems/workspace-sum/languages', (route) =>
    success(route, { items: data.allowedLanguages }),
  );
  await page.route('**/api/problems/workspace-sum', (route) => success(route, data));
  await page.goto('/problems/workspace-sum');
  await expect(page.getByRole('button', { name: '运行', exact: true })).toBeEnabled();
}
const input = (page: Page) => page.getByRole('textbox', { name: '自定义输入数据', exact: true });
const customCase = (page: Page) => page.getByRole('button', { name: '自定义', exact: true });
async function selectAll(page: Page) {
  await page.getByRole('button', { name: /^运行范围/ }).click();
  await page.getByRole('menuitemradio', { name: /^全部样例/ }).click();
}

test('CORE sample results are visible in focus mode and survive returning to the statement', async ({
  page,
}) => {
  let runs = 0;
  await page.route('**/api/custom-runs', async (route) => {
    runs++;
    await success(route, result);
  });
  await setup(page, { ...problem('int add(int a, int b) { return a + b; }'), codeMode: 'CORE' });
  await page.getByRole('button', { name: '专注编辑' }).click();
  const run = page.getByRole('button', { name: '运行', exact: true });
  const response = page.waitForResponse('**/api/custom-runs');
  await run.click();
  expect((await response).ok()).toBe(true);
  const summary = page.getByText('样例全部通过', { exact: true });
  await expect(summary).toBeInViewport();
  await expect(run).toBeEnabled();
  await page.getByRole('button', { name: '显示题面' }).click();
  await expect(summary).toBeInViewport();
  expect(runs).toBe(1);
});

test('runs every sample against its expected output; edits during execution never resubmit', async ({
  page,
}) => {
  let count = 0;
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/custom-runs', async (route) => {
    count++;
    // 自定义输入为空时只跑样例。
    expect(route.request().postDataJSON()).toMatchObject({
      inputText: '1 2',
      source: starterCode,
      problemId,
    });
    expect(route.request().headers()['x-expected-user-id']).toBe(userId);
    await pending;
    await success(route, result);
  });
  await setup(page);
  await customCase(page).click();
  await expect(page.getByRole('button', { name: '运行范围，仅自定义' })).toBeVisible();
  await selectAll(page);
  await expect(page.getByRole('button', { name: '运行', exact: true })).toHaveAccessibleDescription(
    '自定义输入为空，运行将执行全部样例。',
  );
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect.poll(() => count).toBe(1);
  await expect(page.getByRole('button', { name: '正在运行…', exact: true })).toBeDisabled();
  await page.getByRole('tab', { name: '测试用例', exact: true }).click();
  await customCase(page).click();
  await input(page).fill('changed');
  release();
  await expect(page.getByRole('button', { name: '运行', exact: true })).toBeEnabled();
  await expect(input(page)).toBeVisible();
  await page.getByRole('tab', { name: '运行结果', exact: true }).click();
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '预期输出', exact: true })).toContainText('3');
  await expect(page.getByText('代码或输入已修改，这些修改尚未运行。')).toBeVisible();
  await expect(page.getByRole('textbox', { name: '错误输出', exact: true })).toContainText('debug');
  expect(count).toBe(1);
  const codeEditor = page.getByRole('textbox', { name: /^C\+\+ 代码编辑器/ });
  await expect(codeEditor).toBeVisible();
  const editorBox = await page.locator('.monaco-editor').boundingBox();
  expect(editorBox?.height ?? 0).toBeGreaterThan(100);
  await page.screenshot({ path: '/tmp/cherry-custom-run-desktop.png' });
  await page.getByRole('button', { name: /^切换到/ }).click();
  await page.screenshot({ path: '/tmp/cherry-custom-run-light.png', animations: 'disabled' });
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await expect(page.getByRole('tab', { name: '运行结果', exact: true })).toBeVisible();
  await page.emulateMedia({ forcedColors: 'none' });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('tab', { name: '测试', exact: true }).click();
  const consoleBar = page.getByRole('tablist', { name: '测试与提交', exact: true });
  const runButton = page.getByRole('button', { name: '运行', exact: true });
  const submitButton = page.getByRole('button', { name: '提交', exact: true });
  await expect(consoleBar).toBeVisible();
  await expect(runButton).toBeVisible();
  await expect(submitButton).toBeVisible();
  const [tabsBox, runBox, submitBox] = await Promise.all([
    consoleBar.boundingBox(),
    runButton.boundingBox(),
    submitButton.boundingBox(),
  ]);
  const scopeBox = await page.getByRole('button', { name: /^运行范围/ }).boundingBox();
  expect(tabsBox && runBox && tabsBox.y + tabsBox.height <= runBox.y).toBe(true);
  expect(runBox && scopeBox && runBox.x + runBox.width <= scopeBox.x).toBe(true);
  expect(scopeBox && submitBox && scopeBox.x + scopeBox.width <= submitBox.x).toBe(true);
  expect(runBox && submitBox && runBox.y === submitBox.y).toBe(true);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await page.screenshot({ path: '/tmp/cherry-custom-run-mobile.png' });
  await page.reload();
  await page.getByRole('tab', { name: '测试', exact: true }).click();
  await customCase(page).click();
  await expect(input(page)).toBeVisible();
  await expect(input(page)).toHaveText(/^$/);
});
test('replace and clear require confirmation; errors show retry delay without automatic POST', async ({
  page,
}) => {
  let count = 0;
  await page.route('**/api/custom-runs', (route) => {
    count++;
    return route.fulfill({
      status: 429,
      contentType: 'application/problem+json',
      headers: { 'Retry-After': '12', 'X-Request-Id': requestId },
      body: JSON.stringify({
        type: 'urn:cherry-oj:problem:too-many-requests',
        title: '请求过于频繁',
        detail: '请稍后重试。',
        status: 429,
        code: 'TOO_MANY_REQUESTS',
        instance: `urn:cherry-oj:request:${requestId}`,
        meta: { requestId },
      }),
    });
  });
  await setup(page);
  await customCase(page).click();
  await input(page).fill('keep me');
  await page.getByRole('button', { name: '清空', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(input(page)).toContainText('keep me');
  // 样例输入只读；复制到自定义会覆盖手写过的输入，要先确认。
  await page.getByRole('button', { name: '样例 1', exact: true }).click();
  await page.getByRole('button', { name: '复制到自定义', exact: true }).click();
  await page.getByRole('button', { name: '确认替换', exact: true }).click();
  await expect(input(page)).toContainText('1 2');
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect(
    page.getByRole('tabpanel', { name: '运行结果', exact: true }).getByRole('alert'),
  ).toContainText('12 秒');
  expect(count).toBe(1);
});

test('switching accounts clears private input and discards a late result', async ({ page }) => {
  let release: () => void = () => {};
  let received = false;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/custom-runs', async (route) => {
    received = true;
    await pending;
    await success(route, result);
  });
  await setup(page);
  await customCase(page).click();
  await input(page).fill('private input');
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect.poll(() => received).toBe(true);
  await page.route('**/api/auth/session', (route) =>
    success(route, session('USER', 'c8fa9ec9-0709-445c-9e72-185c690e2eba')),
  );
  await page.clock.setFixedTime(Date.now() + 60000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await customCase(page).click();
  await expect(input(page)).toBeVisible();
  await expect(input(page)).toHaveText(/^$/);
  release();
  await page.getByRole('tab', { name: '运行结果', exact: true }).click();
  await expect(page.getByText('尚未运行', { exact: true })).toBeVisible();
  await expect(page.getByText('样例全部通过', { exact: true })).toHaveCount(0);
});

test('selecting a sample from the article targets only that input until all is chosen', async ({
  page,
}) => {
  const inputs: string[] = [];
  await page.route('**/api/custom-runs', (route) => {
    const { inputText } = route.request().postDataJSON() as { inputText: string };
    inputs.push(inputText);
    return success(route, result);
  });
  const data = problem();
  await setup(page, {
    ...data,
    samples: [...data.samples, { ordinal: 2, input: '0 3', output: '3', explanationMarkdown: '' }],
  });
  await page.getByRole('button', { name: '在测试区查看样例 2' }).click();
  const scope = page.getByRole('button', { name: /^运行范围/ });
  await expect(scope).toContainText('仅样例 2');
  expect(inputs).toEqual([]);
  const run = page.getByRole('button', { name: '运行', exact: true });
  await run.click();
  await expect(page.getByText('样例 2 · 通过', { exact: true })).toBeVisible();
  expect(inputs).toEqual(['0 3']);
  await selectAll(page);
  await run.click();
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible();
  expect(inputs).toEqual(['0 3', '1 2', '0 3']);
});

test('a narrow console keeps every sample on one row and reveals the one chosen in the article', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await setup(page, {
    ...problem(),
    samples: Array.from({ length: 12 }, (_, index) => ({
      ordinal: index + 1,
      input: `${index + 1} 1`,
      output: String(index + 2),
      explanationMarkdown: '',
    })),
  });
  await page.getByRole('separator', { name: '调整题目与代码的宽度' }).press('End');
  const cases = page.getByRole('group', { name: '选择测试用例' });
  const last = cases.getByRole('button', { name: '样例 12', exact: true });
  await expect(cases.getByRole('button')).toHaveCount(13);
  await expect(last).not.toBeInViewport();
  await page.getByRole('button', { name: '全部用例', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '样例 9', exact: true }).click();
  const ninth = cases.getByRole('button', { name: '样例 9', exact: true });
  await expect(ninth).toHaveAttribute('aria-pressed', 'true');
  await expect(ninth).toBeInViewport({ ratio: 0.98 });
  await page.getByRole('button', { name: '在测试区查看样例 12', exact: true }).click();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.98 });
  await expect(last).toHaveAttribute('aria-pressed', 'true');
  const rows = await cases
    .getByRole('button')
    .evaluateAll((buttons) =>
      buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
    );
  expect(new Set(rows).size).toBe(1);
  await expect(page.getByRole('textbox', { name: '样例 12输入' })).toContainText('12 1');
  for (const name of ['运行结果', '提交结果', '测试用例']) {
    const tab = page.getByRole('tab', { name, exact: true });
    await expect(tab).toBeInViewport({ ratio: 0.98 });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await expect(last).toBeInViewport({ ratio: 0.98 });
  await page.getByRole('button', { name: '复制到自定义', exact: true }).click();
  await expect(customCase(page)).toBeInViewport({ ratio: 0.98 });
  await expect(input(page)).toContainText('12 1');
  await page.route('**/api/custom-runs', (route) => success(route, result));
  await selectAll(page);
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect(page.getByText('样例通过 1 / 12')).toBeInViewport();
  await page.getByRole('button', { name: '全部用例', exact: true }).click();
  await page.getByRole('menuitemradio', { name: /样例 12/ }).click();
  await expect(page.getByRole('region', { name: '样例 12结果' })).toBeVisible();
  await expect(
    page.getByRole('group', { name: '按用例查看结果' }).getByRole('button', { name: /样例 12/ }),
  ).toBeInViewport({ ratio: 0.98 });
});

test('switching language keeps custom input and run scope but isolates the result', async ({
  page,
}) => {
  const requests: unknown[] = [];
  const c = { id: 'c', displayName: 'C', starterCode: 'int main(void) { return 0; }' };
  const data = problem();
  await page.route('**/api/custom-runs', (route) => {
    requests.push(route.request().postDataJSON());
    return success(route, { ...result, languageId: c.id });
  });
  await setup(page, { ...data, allowedLanguages: [...data.allowedLanguages, c] });
  await customCase(page).click();
  await input(page).fill('4 -1');
  const picker = page.getByRole('button', { name: /作答语言$/ });
  await picker.click();
  await page.getByRole('option', { name: 'C', exact: true }).click();
  await expect(input(page)).toContainText('4 -1');
  await expect(page.getByRole('button', { name: /^运行范围/ })).toContainText('仅自定义');
  await page.getByRole('button', { name: '运行', exact: true }).click();
  const report = page.getByRole('region', { name: '自定义结果', exact: true });
  await expect(report.getByRole('textbox', { name: '实际输出' })).toContainText('3');
  expect(requests).toMatchObject([{ languageId: c.id, source: c.starterCode, inputText: '4 -1' }]);
  await picker.click();
  await page.getByRole('option', { name: 'C++', exact: true }).click();
  await page.getByRole('tab', { name: '运行结果', exact: true }).click();
  await expect(page.getByText('尚未运行', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '测试用例', exact: true }).click();
  await expect(input(page)).toContainText('4 -1');
});

test('the first difference scrolls inside both outputs without pushing the summary away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  const prefix = '1\n'.repeat(250);
  const output = prefix + '42';
  const text = prefix + '24';
  await page.route('**/api/custom-runs', (route) =>
    success(route, {
      ...result,
      stdout: { text, capturedBytes: text.length, truncated: false },
    }),
  );
  const data = problem();
  await setup(page, { ...data, samples: data.samples.map((sample) => ({ ...sample, output })) });
  await page.getByRole('button', { name: '运行', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: '运行结果' });
  await expect(panel.getByText('第 251 项不同')).toBeInViewport();
  for (const [name, token] of [
    ['实际输出', '24'],
    ['预期输出', '42'],
  ] as const) {
    const box = panel.getByRole('textbox', { name, exact: true });
    await expect(box.getByText(token, { exact: true })).toBeInViewport();
  }
  await expect(panel.getByText('样例通过 0 / 1')).toBeInViewport();
  expect(await panel.evaluate((el) => el.scrollTop)).toBe(0);
});

test('a wrong sample is selected first and custom input runs after the samples', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  const inputs: string[] = [];
  await page.route('**/api/custom-runs', async (route) => {
    const body = route.request().postDataJSON() as { inputText: string };
    inputs.push(body.inputText);
    const text = body.inputText === '1 2' ? '4\n' : 'own\n';
    await success(route, {
      ...result,
      stdout: { text, capturedBytes: text.length, truncated: false },
      stderr: { text: '', capturedBytes: 0, truncated: false },
    });
  });
  await setup(page);
  await customCase(page).click();
  await input(page).fill('5 6');
  await selectAll(page);
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect(page.getByText('样例通过 0 / 1', { exact: true })).toBeVisible();
  expect(inputs).toEqual(['1 2', '5 6']);
  const report = page.getByRole('region', { name: '样例 1结果', exact: true });
  await expect(report.getByText('WA · 答案错误', { exact: true })).toBeInViewport();
  await expect(report.getByText('第 1 项不同', { exact: true })).toBeInViewport();
  await expect(report.getByRole('textbox', { name: '实际输出', exact: true })).toContainText('4');
  await expect(report.getByRole('textbox', { name: '预期输出', exact: true })).toContainText('3');
  await report.getByRole('button', { name: '查看测试用例', exact: true }).click();
  await expect(page.getByRole('button', { name: '样例 1', exact: true })).toBeFocused();
  await expect(page.getByRole('textbox', { name: '预期输出', exact: true })).toContainText('3');
  await page.getByRole('tab', { name: '运行结果', exact: true }).click();
  await page.getByRole('button', { name: '自定义 （运行完成）', exact: true }).click();
  const own = page.getByRole('region', { name: '自定义结果', exact: true });
  await expect(own.getByRole('textbox', { name: '实际输出', exact: true })).toContainText('own');
  await expect(own.getByRole('textbox', { name: '预期输出', exact: true })).toHaveCount(0);
  await own.getByRole('button', { name: '编辑自定义输入', exact: true }).click();
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toContainText('5 6');
});

test('completing a run keeps the case the student opened to inspect', async ({ page }) => {
  let finishCustom: () => void = () => {};
  const customPending = new Promise<void>((resolve) => {
    finishCustom = resolve;
  });
  await page.route('**/api/custom-runs', async (route) => {
    const { inputText } = route.request().postDataJSON() as { inputText: string };
    if (inputText === '5 6') await customPending;
    const text = inputText === '1 2' ? '4\n' : '11\n';
    await success(route, {
      ...result,
      stdout: { text, capturedBytes: text.length, truncated: false },
    });
  });
  await setup(page);
  await customCase(page).click();
  await input(page).fill('5 6');
  await page.getByRole('button', { name: '样例 1', exact: true }).click();
  await selectAll(page);
  await page.getByRole('button', { name: '运行', exact: true }).click();

  try {
    const runningCustom = page.getByRole('button', { name: '自定义 （运行中）', exact: true });
    await runningCustom.click();
    await expect(runningCustom).toHaveAttribute('aria-pressed', 'true');
  } finally {
    finishCustom();
  }

  const own = page.getByRole('region', { name: '自定义结果', exact: true });
  await expect(own.getByRole('textbox', { name: '实际输出', exact: true })).toContainText('11');
  await expect(
    page.getByRole('button', { name: '自定义 （运行完成）', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('Ctrl+Enter runs from inside the code editor without inserting a newline', async ({
  page,
}) => {
  let count = 0;
  await page.route('**/api/custom-runs', async (route) => {
    count++;
    await success(route, result);
  });
  await setup(page);
  await page.locator('.monaco-editor .view-lines').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible();
  expect(count).toBe(1);
  await expect(page.locator('.monaco-editor .view-line')).toHaveCount(1);
});

test('the selected run scope includes empty custom input and applies equally to shortcuts', async ({
  page,
}) => {
  const inputs: string[] = [];
  await page.route('**/api/custom-runs', async (route) => {
    const { inputText } = route.request().postDataJSON() as { inputText: string };
    inputs.push(inputText);
    await success(route, result);
  });
  await setup(page);
  const scope = page.getByRole('button', { name: /^运行范围/ });
  const run = page.getByRole('button', { name: '运行', exact: true });
  await scope.press('Enter');
  await page.getByRole('menuitemradio', { name: /仅自定义输入/ }).press('Enter');
  await expect(scope).toContainText('仅自定义');
  await expect(run).toHaveAccessibleDescription('仅运行自定义空输入。');
  expect(inputs).toEqual([]);
  await page.locator('.monaco-editor .view-lines').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('region', { name: '自定义结果' })).toContainText('无输入');
  expect(inputs).toEqual(['']);
  await page.getByRole('tab', { name: '测试用例' }).click();
  await input(page).fill('do not run this');
  await page.getByRole('button', { name: '样例 1', exact: true }).click();
  await expect(scope).toContainText('仅样例 1');
  await run.click();
  await expect(page.getByText('样例 1 · 通过', { exact: true })).toBeVisible();
  expect(inputs).toEqual(['', '1 2']);
  await page.locator('.monaco-editor .view-lines').click({ position: { x: 5, y: 5 } });
  await page.keyboard.insertText('// edited');
  await expect(page.getByText('代码或输入已修改，这些修改尚未运行。')).toBeVisible();
  await page.getByRole('button', { name: '查看运行代码' }).click();
  const dialog = page.getByRole('dialog', { name: '本次运行代码' });
  // 快速从运行按钮切换到代码，上一层工具提示不能拦截弹窗的 Escape。
  await expect(dialog).toBeFocused();
  const frozen = page.getByRole('textbox', { name: '本次运行代码' });
  await expect(frozen).toContainText(starterCode);
  await expect(frozen).not.toContainText('edited');
  await expect(frozen).not.toBeEditable();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '查看运行代码' })).toBeFocused();
  expect(inputs).toEqual(['', '1 2']);
});
