import { expect, type Page, type Route, test } from '@playwright/test';

import type { EditTestDataRequest, TestData } from '../src/generated/api/types.gen.js';

const problemId = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772';
const time = '2026-10-07T01:00:00Z';
const digest = '6c67e6d15542f93808352ac2b692f3772e1243d09bd34b2366b9b212345a07e4';
const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';

const testData: TestData = {
  digest,
  testcaseCount: 2,
  totalBytes: 16,
  updatedAt: time,
  manifest: { testcaseCount: 2, totalBytes: 16, files: [] },
};

function adminProblem(overrides: object = {}) {
  return {
    id: problemId,
    slug: 'published',
    visibility: 'PUBLIC',
    status: 'ACTIVE',
    codeMode: 'ACM',
    title: '已公开题目',
    statementMarkdown: '题面',
    inputDescriptionMarkdown: '输入',
    outputDescriptionMarkdown: '输出',
    constraintsMarkdown: null,
    hintMarkdown: null,
    difficulty: 'EASY',
    tags: [],
    samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
    allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: 'int main() {}' }],
    testData,
    createdAt: time,
    updatedAt: time,
    publishedAt: time,
    rowVersion: 4,
    ...overrides,
  };
}

async function success(route: Route, data: object) {
  await route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({ data, meta: { requestId } }),
  });
}

/** 一个按路径分发的假后端：题目只有一份内容，没有版本、草稿或部署。 */
async function mockBackend(
  page: Page,
  state: {
    problem: ReturnType<typeof adminProblem>;
    requests: { method: string; path: string; body: unknown }[];
  },
) {
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/session')
      return success(route, {
        authenticated: true,
        user: {
          id: problemId,
          username: 'admin',
          role: 'ADMIN',
          status: 'ACTIVE',
          passwordChangeRequired: false,
          createdAt: time,
          updatedAt: time,
          rowVersion: 0,
        },
      });
    if (path === '/api/admin/languages')
      return success(route, {
        items: [
          {
            id: 'cpp',
            displayName: 'C++',
            solutionPrefix: '#include <bits/stdc++.h>\nusing namespace std;\n',
            updatedAt: time,
          },
        ],
      });
    if (path === `/api/admin/problems/${problemId}/limits`)
      return success(route, {
        languages: [
          {
            languageId: 'cpp',
            limitSource: 'BASE',
            cpuNs: 1000000000,
            memoryBytes: 268435456,
            clockNs: null,
            calibrationId: problemId,
            cpuCapped: false,
            memoryCapped: false,
            unavailableReason: null,
          },
        ],
      });
    if (path === '/api/auth/csrf')
      return success(route, {
        token: 'csrf-token-that-is-long-enough',
        headerName: 'X-CSRF-Token',
      });
    if (request.method() !== 'GET') {
      state.requests.push({
        method: request.method(),
        path,
        body: path.endsWith('/test-data') ? undefined : (request.postDataJSON() as unknown),
      });
    }
    if (path === `/api/admin/problems/${problemId}/publish-check`)
      return success(route, {
        ready: true,
        checks: [
          'CONTENT',
          'SAMPLES',
          'LANGUAGE',
          'TEST_DATA',
          'CALIBRATION',
          'ONLINE_JUDGE_NODE',
        ].map((code) => ({ code, passed: true, message: code })),
      });
    if (path === `/api/admin/problems/${problemId}/test-data` && request.method() === 'PUT')
      return success(route, { ...testData, digest: 'b'.repeat(64), testcaseCount: 3 });
    if (path === `/api/admin/problems/${problemId}/unpublish`) {
      state.problem = adminProblem({ visibility: 'PRIVATE', rowVersion: 5 });
      return success(route, state.problem);
    }
    if (path === `/api/admin/problems/${problemId}` && request.method() === 'PATCH') {
      const body = request.postDataJSON() as { title: string; rowVersion: number };
      if (body.rowVersion !== state.problem.rowVersion)
        return route.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          headers: { 'X-Request-Id': requestId },
          body: JSON.stringify({
            type: 'about:blank',
            title: '资源已改变',
            status: 409,
            code: 'ROW_VERSION_CONFLICT',
            meta: { requestId },
          }),
        });
      state.problem = { ...state.problem, title: body.title, rowVersion: body.rowVersion + 1 };
      return success(route, state.problem);
    }
    if (path === `/api/admin/problems/${problemId}`) return success(route, state.problem);
    throw new Error(`Unexpected API ${request.method()} ${path}`);
  });
}

test('a public problem is edited in place and the change is saved without any draft step', async ({
  page,
}) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}`);

  await expect(page.getByText('这道题已公开')).toBeVisible();
  await expect(page.getByText('保存会立即对学生生效')).toBeVisible();
  const title = page.getByLabel('题目标题');
  await expect(title).toBeEnabled();
  await title.fill('已公开题目（改了就是改了）');
  await page.getByRole('button', { name: '保存', exact: true }).click();

  await expect.poll(() => state.requests.find((item) => item.method === 'PATCH')).toBeTruthy();
  const patch = state.requests.find((item) => item.method === 'PATCH');
  expect(patch?.path).toBe(`/api/admin/problems/${problemId}`);
  expect(patch?.body).toMatchObject({
    slug: 'published',
    title: '已公开题目（改了就是改了）',
    rowVersion: 4,
  });
  expect(patch?.body).not.toHaveProperty('changeSummary');
  await expect(page.getByText(/^已保存/)).toBeVisible();
});

test('an autosave conflict keeps local edits and asks before leaving until the latest version is loaded', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', publishedAt: null }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await page.clock.install();
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}`);

  const title = page.getByLabel('题目标题');
  await expect(title).toHaveValue('已公开题目');
  state.problem = { ...state.problem, title: '其他窗口的修改', rowVersion: 5 };
  await title.fill('当前窗口的修改');
  await expect(page.getByText('服务端已有更新，本地内容仍保留')).toBeVisible();
  await expect(title).toHaveValue('当前窗口的修改');
  await page.clock.fastForward(3_000);
  expect(state.requests.filter((request) => request.method === 'PATCH')).toHaveLength(1);

  await page
    .getByRole('navigation', { name: '管理侧栏导航' })
    .getByRole('link', { name: '题目', exact: true })
    .click();
  const leave = page.getByRole('dialog', { name: '离开前确认未提交内容' });
  await expect(leave).toContainText('题目修改尚未保存。');
  await leave.getByRole('button', { name: '留在工作台' }).click();
  await expect(title).toHaveValue('当前窗口的修改');

  await page.getByRole('button', { name: '加载服务端最新版本' }).click();
  await expect(title).toHaveValue('其他窗口的修改');
  await expect(page.getByText('服务端已有更新，本地内容仍保留')).toHaveCount(0);
  await title.fill('合并后的修改');
  await expect.poll(() => state.problem.title).toBe('合并后的修改');
  expect(state.problem.rowVersion).toBe(6);
});

test('an admin can take a public problem back to private', async ({ page }) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}?panel=publish`);

  // 公开设置对话框本身就是确认步骤：点"取消公开"即提交。
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('题目已公开。取消公开后变回私有')).toBeVisible();
  await dialog.getByRole('button', { name: '取消公开', exact: true }).click();

  await expect
    .poll(() => state.requests.find((item) => item.path.endsWith('/unpublish')))
    .toBeTruthy();
  expect(state.requests.find((item) => item.path.endsWith('/unpublish'))?.body).toEqual({
    rowVersion: 4,
  });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '私有', exact: true }).click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: '公开题目', exact: true }),
  ).toBeVisible();
});

test('replacing the test data uses PUT and warns that the old calibration is stale', async ({
  page,
}) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);

  await page.getByRole('button', { name: 'ZIP 导入' }).click();
  await expect(page.getByText('当前测试数据', { exact: true })).toBeVisible();
  await page.getByLabel('测试数据 ZIP').setInputFiles({
    name: 'data.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('PK'),
  });

  await expect.poll(() => state.requests.find((item) => item.method === 'PUT')).toBeTruthy();
  expect(state.requests.find((item) => item.method === 'PUT')?.path).toBe(
    `/api/admin/problems/${problemId}/test-data`,
  );
  await expect(page.getByText('旧的标定已过期，请重新标定')).toBeVisible();
});

test('edits paired files atomically and preserves the draft when the server has newer test data', async ({
  page,
}) => {
  const path = `/api/admin/problems/${problemId}/test-data`;
  const files: Record<string, string> = {
    '01.in': '\uFEFF1 \t\r\n',
    '01.out': '1\n',
    '02.in': '',
    '02.out': 'ignored',
  };
  const data = (value: string, names: string[]): TestData => {
    const entries = names.map((name) => ({
      name,
      sizeBytes: Buffer.byteLength(files[name] ?? ''),
      sha256: value,
    }));
    const testcaseCount = entries.length / 2;
    const totalBytes = entries.reduce((sum, file) => sum + file.sizeBytes, 0);
    return {
      digest: value,
      testcaseCount,
      totalBytes,
      updatedAt: time,
      manifest: { testcaseCount, totalBytes, files: entries },
    };
  };
  const state = {
    problem: adminProblem({ testData: data(digest, Object.keys(files)) }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  const reads: string[] = [];
  const writes: EditTestDataRequest[] = [];
  await mockBackend(page, state);
  await page.route(`**${path}/files/*?digest=*`, (route) => {
    const url = new URL(route.request().url());
    const name = decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf('/') + 1));
    reads.push(name);
    expect(url.searchParams.get('digest')).toBe(state.problem.testData.digest);
    const body = Buffer.from(files[name] ?? '');
    return route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'X-Request-Id': requestId, 'Content-Length': String(body.length) },
      body,
    });
  });
  await page.route(`**${path}`, (route) => {
    const request = route.request().postDataJSON() as EditTestDataRequest;
    writes.push(request);
    if (writes.length === 2) {
      state.problem = {
        ...state.problem,
        testData: data('c'.repeat(64), ['first.in', 'first.out', '03.in', '03.out']),
      };
      return route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        headers: { 'X-Request-Id': requestId },
        body: JSON.stringify({
          type: 'about:blank',
          title: '数据已改变',
          status: 409,
          code: 'TEST_DATA_CHANGED',
          meta: { requestId },
        }),
      });
    }
    files['first.in'] = request.testcases[0]?.input ?? '';
    files['first.out'] = files['01.out'] ?? '';
    state.problem = {
      ...state.problem,
      testData: data('b'.repeat(64), ['first.in', 'first.out', '03.in', '03.out']),
    };
    return success(route, state.problem.testData);
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);

  const dialog = page.getByRole('dialog', { name: '测试数据', exact: true });
  const input = dialog.getByRole('textbox', { name: '01.in', exact: true });
  await expect(input).toBeVisible();
  expect(reads).toEqual(['01.in']);
  await expect(dialog.getByText(/UTF-8 BOM · CRLF/)).toBeVisible();
  await input.press('ControlOrMeta+A');
  await page.keyboard.insertText('2 \t\n\n');
  const fileTabs = dialog.getByRole('tablist', { name: '选择文件' });
  const inputTab = fileTabs.getByRole('tab', { name: '01.in', exact: true });
  const outputTab = fileTabs.getByRole('tab', { name: '01.out', exact: true });
  await inputTab.press('ArrowRight');
  await expect(outputTab).toBeFocused();
  await outputTab.press('Enter');
  await expect(dialog.getByRole('textbox', { name: '01.out', exact: true })).toBeVisible();
  await inputTab.click();

  await dialog.getByRole('button', { name: 'ZIP 导入' }).click();
  await expect(dialog.getByRole('button', { name: '选择 ZIP', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: '返回文件编辑' }).click();
  await expect(input).toContainText('2');

  const actions = dialog.getByRole('button', { name: '测试点操作', exact: true });
  await actions.click();
  await page.getByRole('menuitem', { name: '重命名测试点', exact: true }).click();
  await page.getByLabel('测试点名称').fill('first');
  await page
    .getByRole('dialog', { name: '重命名测试点' })
    .getByRole('button', { name: '确定' })
    .click();
  const list = dialog.getByRole('complementary', { name: '测试点列表' });
  await list.getByRole('button', { name: '02', exact: true }).click();
  await actions.click();
  await page.getByRole('menuitem', { name: '移除测试点', exact: true }).click();
  await dialog.getByRole('button', { name: '新增测试点', exact: true }).click();
  await page.getByLabel('测试点名称').fill('03');
  await page
    .getByRole('dialog', { name: '新增测试点' })
    .getByRole('button', { name: '确定' })
    .click();
  await dialog.getByRole('textbox', { name: '03.in', exact: true }).press('ControlOrMeta+s');
  const confirm = page.getByRole('dialog', { name: '保存公开题目的测试数据' });
  await expect(confirm).toBeVisible();
  expect(writes).toHaveLength(0);
  await confirm.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByText(/已保存 2 组测试数据/)).toBeVisible();
  expect(writes[0]).toEqual({
    baseDigest: digest,
    testcases: [
      { name: 'first', sourceName: '01', input: '\uFEFF2 \t\r\n\r\n' },
      { name: '03', input: '', output: '' },
    ],
  });

  await page.setViewportSize({ width: 320, height: 720 });
  await expect(dialog.getByRole('combobox', { name: '测试点' })).toBeVisible();
  const newInput = dialog.getByRole('textbox', { name: '03.in', exact: true });
  await newInput.click();
  await page.keyboard.insertText('未保存输入');
  await dialog.getByRole('button', { name: '保存修改' }).click();
  await confirm.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByText(/服务器上的测试数据已更新/)).toBeVisible();
  await expect(newInput).toContainText('未保存输入');
  await expect(dialog.getByRole('button', { name: '保存修改' })).toBeDisabled();
  await page.keyboard.press('Escape');
  const discard = page.getByRole('dialog', { name: '放弃测试数据修改' });
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: '取消', exact: true }).click();
  await expect(newInput).toContainText('未保存输入');
  expect(
    await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1);
});

test('an archived problem is read-only', async ({ page }) => {
  const state = {
    problem: adminProblem({ status: 'ARCHIVED', visibility: 'PRIVATE' }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);

  await page.getByRole('button', { name: 'ZIP 导入' }).click();
  await expect(page.getByText('这道题已归档，当前为只读状态')).toBeVisible();
  await expect(page.getByLabel('测试数据 ZIP')).toBeDisabled();
  await page.goto(`/admin/problems/${problemId}?panel=calibration`);
  await expect(page.getByRole('button', { name: '运行参考程序标定', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 只读题目没有保存按钮，正文也不可编辑。
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('题目标题')).toHaveAttribute('readonly', '');
  await expect(page.getByRole('textbox', { name: '题目正文' })).toHaveAttribute(
    'contenteditable',
    'false',
  );
});
