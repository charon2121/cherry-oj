import { expect, type Locator, type Page, type Route, test } from '@playwright/test';

import type {
  EditTestDataRequest,
  SaveVerificationProgram,
  StartVerificationRun,
  TestData,
} from '../src/generated/api/types.gen.js';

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

async function success(route: Route, data: object, metadata: object = {}) {
  await route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({ data, meta: { requestId, ...metadata } }),
  });
}

/** 一个按路径分发的假后端：题目只有一份内容，没有版本、草稿或部署。 */
async function mockBackend(
  page: Page,
  state: {
    problem: ReturnType<typeof adminProblem>;
    requests: { method: string; path: string; body: unknown }[];
  },
  adminId = problemId,
) {
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/auth/session')
        return success(route, {
          authenticated: true,
          user: {
            id: adminId,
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
      if (
        path === `/api/admin/problems/${problemId}/package/materials` &&
        request.method() === 'GET'
      )
        return success(route, {
          rowVersion: state.problem.rowVersion,
          references: state.problem.allowedLanguages.map(({ id }) => ({
            languageId: id,
            referenceSource: null,
          })),
          authoring: null,
          limitHints: [],
        });
      if (path === `/api/admin/problems/${problemId}/authoring/jobs` && request.method() === 'GET')
        return success(route, { items: [] });
      if (path === `/api/admin/problems/${problemId}/limits`)
        return success(route, {
          languages: state.problem.allowedLanguages.map(({ id }, index) => ({
            languageId: id,
            limitSource: index ? 'DERIVED' : 'BASE',
            method: 'MANUAL',
            cpuNs: 1000000000,
            memoryBytes: 268435456,
            clockNs: null,
            calibrationId: problemId,
            cpuCapped: false,
            memoryCapped: false,
            unavailableReason: null,
          })),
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
        const body = request.postDataJSON() as Pick<
          ReturnType<typeof adminProblem>,
          'title' | 'statementMarkdown' | 'samples' | 'rowVersion'
        >;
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
        state.problem = {
          ...state.problem,
          title: body.title,
          statementMarkdown: body.statementMarkdown,
          samples: body.samples,
          rowVersion: body.rowVersion + 1,
        };
        return success(route, state.problem);
      }
      if (path === `/api/admin/problems/${problemId}`) return success(route, state.problem);
      throw new Error(`Unexpected API ${request.method()} ${path}`);
    },
  );
}

async function addFromEditor(page: Page, name: string) {
  await page.getByRole('button', { name: '添加数据', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

async function openDataTool(page: Page, name: string) {
  await page.getByRole('button', { name: '程序工具', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

test('admin pages and split preview keep the same outer edges as the problem list', async ({
  page,
}) => {
  await mockBackend(page, { problem: adminProblem(), requests: [] });
  await page.route('**/api/admin/judging/judge-nodes', (route) => success(route, { items: [] }));
  for (const resource of ['problems', 'users']) {
    await page.route(`**/api/admin/${resource}?**`, (route) =>
      success(
        route,
        { items: [] },
        {
          pagination: { kind: 'page', page: 1, size: 20, totalElements: 0, totalPages: 0 },
        },
      ),
    );
  }

  const main = page.getByRole('main');
  const header = main.locator('header').first();
  const edges = (locator: Locator) =>
    locator.evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      return { left, right };
    });

  for (const width of [320, 1680]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/admin/problems');
    const list = await edges(header);
    for (const path of ['/admin', '/admin/users', '/admin/languages', '/admin/languages/cpp']) {
      await page.goto(path);
      expect(await edges(header), path).toEqual(list);
    }
    await page.goto(`/admin?problemId=${problemId}`);
    expect(await edges(main.getByRole('region', { name: '判题服务' }))).toEqual(list);

    await page.goto(`/admin/problems/${problemId}`);
    const statement = main.getByRole('form', { name: '题面文档', exact: true });
    await expect(statement.getByRole('region', { name: '题面', exact: true })).toBeVisible();
    expect(await edges(statement)).toEqual(list);
    expect(await edges(main.getByRole('navigation', { name: '面包屑' }))).toMatchObject({
      left: list.left,
    });
    if (width === 1680) {
      await page.getByRole('button', { name: '边写边看' }).click();
      const preview = main.getByRole('complementary', { name: '题面预览' });
      expect((await edges(preview.locator('header'))).right).toBe(list.right);
      expect((await edges(statement)).left).toBe(list.left);
    }
  }
});

test('the dashboard resumes a private problem at data preparation and restores the filtered row', async ({
  page,
}) => {
  const problem = adminProblem({
    visibility: 'PRIVATE',
    title: '待出题',
    publishedAt: null,
    testData: null,
  });
  await mockBackend(page, { problem, requests: [] });
  await page.route('**/api/admin/judging/judge-nodes', (route) => success(route, { items: [] }));
  await page.route('**/api/admin/problems?**', (route) =>
    success(
      route,
      { items: [{ ...problem, hasTestData: false }] },
      {
        pagination: { kind: 'page', page: 1, size: 20, totalElements: 1, totalPages: 1 },
      },
    ),
  );
  await page.goto('/admin');
  await page.getByRole('link', { name: '准备数据 · 待出题' }).click();
  const data = page.getByRole('region', { name: '测试数据' });
  await expect(data.getByRole('region', { name: '测试文件列表' })).toBeVisible();
  await expect(data.getByRole('button', { name: 'ZIP 导入' })).toBeVisible();
  await expect(data.getByRole('button', { name: '用标程生成答案' })).toHaveCount(0);
  await data.getByRole('button', { name: '程序工具' }).click();
  await expect(page.getByRole('menuitem')).toHaveCount(3);
  await expect(page.getByRole('menuitem', { name: '高级生成与验题' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '用标程生成答案' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '任务记录' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page
    .getByRole('navigation', { name: '管理主导航' })
    .getByRole('link', { name: '题目' })
    .click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('status') === 'ACTIVE' &&
      url.searchParams.get('visibility') === 'PRIVATE',
  );
  await expect(page.getByRole('link', { name: '待出题', exact: true })).toBeFocused();
});

test('the list reuses the latest workbench check even when the problem timestamp is unchanged', async ({
  page,
}) => {
  const problem = adminProblem({ visibility: 'PRIVATE', title: '等待标定', publishedAt: null });
  await mockBackend(page, { problem, requests: [] });
  await page.route('**/api/admin/problems?**', (route) =>
    success(
      route,
      { items: [{ ...problem, hasTestData: true }] },
      {
        pagination: { kind: 'page', page: 1, size: 20, totalElements: 1, totalPages: 1 },
      },
    ),
  );
  let checks = 0;
  await page.route('**/api/admin/problems/*/publish-check', (route) => {
    const ready = ++checks > 1;
    return success(route, {
      ready,
      checks: [{ code: 'CALIBRATION', passed: ready, message: ready ? '限制有效' : '待标定' }],
    });
  });
  await page.goto('/admin/problems');
  const list = page.getByRole('table', { name: '题目' });
  await expect(list.getByRole('status')).toHaveText('有测试数据');
  expect(checks).toBe(0);
  await list.getByRole('button', { name: '检查进度 · 等待标定' }).click();
  await list.getByRole('link', { name: '设置限制 · 等待标定' }).click();
  await expect(
    page.getByRole('button', { name: '公开检查', exact: true }),
  ).toHaveAccessibleDescription('可以公开');
  await page
    .getByRole('navigation', { name: '管理主导航' })
    .getByRole('link', { name: '题目' })
    .click();
  await expect(list.getByRole('status')).toHaveText('可以公开');
  await expect(list.getByRole('link', { name: '公开检查 · 等待标定' })).toBeVisible();
  expect(checks).toBe(2);
});

test('a public edit requires at least one side of each sample, including with keyboard save', async ({
  page,
}) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}`);
  await page.getByRole('button', { name: '添加样例' }).click();
  const save = page.getByRole('button', { name: '保存题面并生效', exact: true });
  await expect(save).toBeDisabled();
  await expect(
    page.getByRole('alert').filter({ hasText: '样例 2 的输入和输出均为空' }),
  ).toBeVisible();
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: '程序配置', exact: true }).click();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: '返回样例', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '样例 2输入', exact: true })).toBeFocused();
  const output = page.getByRole('textbox', { name: '样例 2输出', exact: true });
  await output.click();
  await page.keyboard.insertText('0');
  await expect(save).toBeEnabled();
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => state.requests.filter(({ method }) => method === 'PATCH').map(({ body }) => body))
    .toEqual([
      expect.objectContaining({
        samples: [
          ...adminProblem().samples,
          { ordinal: 2, input: '', output: '0', explanationMarkdown: null },
        ],
      }),
    ]);
});

test('a public problem is edited in place and the change is saved without any draft step', async ({
  page,
}) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}`);

  await expect(page.getByRole('link', { name: '查看已公开题面' })).toBeVisible();
  await expect(
    page.getByRole('toolbar', { name: '出题步骤' }).locator('[data-slot="chip"]'),
  ).toHaveCount(0);
  await expect(page.getByText('修改保存后立即生效')).toBeVisible();
  const title = page.getByLabel('题目标题');
  await expect(title).toBeEnabled();
  await title.fill('已公开题目（改了就是改了）');
  await page.getByRole('button', { name: '保存题面并生效', exact: true }).click();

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

test('the narrow header keeps the back link and recovery actions separate after a save conflict', async ({
  page,
}) => {
  const state = { problem: adminProblem(), requests: [] };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 320, height: 540 });
  await page.goto('/admin/problems/' + problemId);
  const title = page.getByRole('textbox', { name: '题目标题' });
  await title.fill('保留本地编辑');
  state.problem = adminProblem({ rowVersion: 5 });
  await page.getByRole('button', { name: '保存题面并生效' }).click();
  const failure = page.getByRole('button', { name: '保存失败', exact: true });
  await expect(failure).toBeInViewport({ ratio: 1 });
  const back = page.getByRole('navigation', { name: '面包屑' }).getByRole('link');
  const published = page.getByRole('link', { name: '查看已公开题面' });
  expect(await back.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(
    await published.evaluate((el) => el.getBoundingClientRect().left),
  );
  await failure.click();
  await expect(page.getByRole('alert').filter({ hasText: '服务端已有更新' })).toBeFocused();
  await expect(title).toHaveValue('保留本地编辑');
});

test('calibration shortcuts never publish the background statement and preview compares without writing', async ({
  page,
}) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.route('**/package/materials', (route) =>
    success(route, {
      rowVersion: 4,
      references: [{ languageId: 'cpp', referenceSource: 'int main() {}' }],
      authoring: null,
      limitHints: [],
    }),
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/admin/problems/${problemId}`);
  const title = page.getByLabel('题目标题');
  await title.fill('未发布的标题');
  await page.getByRole('button', { name: '运行限制', exact: true }).click();
  const dialog = page.getByRole('region', { name: '运行限制', exact: true });
  await dialog.getByRole('button', { name: '用标程标定' }).click();
  await expect(dialog.getByRole('button', { name: '运行参考程序标定' })).toBeInViewport({
    ratio: 1,
  });
  await dialog.getByRole('button', { name: '载入已保存标程' }).click();
  const editor = dialog.getByRole('textbox', { name: 'C++ 参考程序编辑器' });
  await expect(editor).toContainText('int main() {}');
  await editor.press('Meta+s');
  await editor.press('Control+s');
  await expect(dialog.getByText('先保存题目修改。')).toBeVisible();
  await page.getByRole('button', { name: '题面', exact: true }).click();
  await page.getByRole('button', { name: '预览本次修改' }).click();
  const preview = page.getByRole('dialog', { name: '题面预览' });
  await expect(preview.getByRole('heading', { name: '未发布的标题' })).toBeVisible();
  await page.keyboard.press('Meta+s');
  await preview.getByRole('tab', { name: '线上已保存' }).click();
  await expect(preview.getByRole('heading', { name: '已公开题目' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(state.requests).toEqual([]);
  await title.press('Control+s');
  await expect.poll(() => state.problem.title).toBe('未发布的标题');
  expect(state.requests).toHaveLength(1);
});

test('unfinished build edits survive tool changes, block leaving and transfer only after explicit save', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', publishedAt: null }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.route('**/authoring/jobs', (route) => success(route, { items: [] }));
  let material = {
    rowVersion: 4,
    references: [{ languageId: 'cpp', referenceSource: 'saved reference' }],
    authoring: null,
    limitHints: [],
  };
  const writes: unknown[] = [];
  await page.route('**/package/materials', (route) => {
    if (route.request().method() === 'PUT') {
      material = route.request().postDataJSON() as typeof material;
      writes.push(material);
    }
    return success(route, material);
  });
  await page.goto(`/admin/problems/${problemId}`);
  const open = page.getByRole('menuitem', { name: /^自动出题/ });
  await page.getByRole('button', { name: '更多操作', exact: true }).click();
  await open.click();
  const tool = page.getByRole('dialog', { name: '自动出题' });
  await tool.getByRole('tab', { name: '高级生成与验题' }).click();
  const generator = tool.getByRole('textbox', { name: '生成器', exact: true });
  await tool.getByRole('button', { name: '生成并验题' }).click();
  await expect(generator).toBeFocused();
  await expect(tool.getByRole('alert')).toContainText('生成器');
  await tool.getByRole('button', { name: '查看 5 项问题' }).click();
  await tool.getByRole('button', { name: /输入校验器不能为空/ }).click();
  await expect(tool.getByRole('textbox', { name: '输入校验器' })).toBeFocused();
  await generator.fill('int main() {return 0;}');
  await generator.press('Control+s');
  await tool.getByRole('tab', { name: '语言与标程' }).click();
  const cpu = tool.getByLabel('CPU 时间（秒）');
  await cpu.fill('1.001');
  await tool.getByRole('tab', { name: '高级 JSON' }).click();
  const json = tool.getByRole('textbox', { name: '本次构建计划 JSON' });
  await expect(json).toContainText('1001000000');
  await expect(json).toContainText('return 0;');
  await tool.getByRole('tab', { name: '工具程序' }).click();
  await page.keyboard.press('Escape');
  await expect(tool).toBeHidden();
  const back = page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题目', exact: true });
  await back.click();
  const leave = page.getByRole('dialog', { name: '离开前确认未提交内容' });
  await expect(leave).toContainText('本次构建计划');
  await leave.getByRole('button', { name: '留在工作台' }).click();
  await page.getByRole('button', { name: '更多操作', exact: true }).click();
  await open.click();
  await expect(generator).toContainText('return 0;');
  await page.setViewportSize({ width: 320, height: 720 });
  for (const name of ['工具程序', '测试点', '语言与标程', '高级 JSON']) {
    await tool.getByRole('tab', { name, exact: true }).click();
    const panel = tool.getByRole('tabpanel', { name: '高级生成与验题 · 临时' });
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await tool.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(tool.getByRole('button', { name: '生成并验题' })).toBeInViewport({ ratio: 1 });
  }
  await tool.getByRole('button', { name: '转到出题材料' }).click();
  await tool.getByRole('button', { name: '载入本次构建计划' }).click();
  await expect(tool.getByText(/已载入本次计划/)).toBeVisible();
  expect(writes).toHaveLength(0);
  await tool.getByRole('button', { name: '保存材料' }).click();
  await expect(tool.getByText('出题材料已保存。')).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    references: [{ languageId: 'cpp', referenceSource: 'saved reference' }],
    authoring: {
      generatorSource: 'int main() {return 0;}',
      oracleSource: null,
      validatorSource: null,
      languages: [{ languageId: 'cpp', limits: { cpuNs: 1001000000 }, wrongSolutions: [] }],
    },
  });
  await expect(tool.getByRole('tab', { name: '高级生成与验题', exact: true })).toBeVisible();
  await page.reload();
  await expect(tool).toBeVisible();
  await tool.getByRole('tab', { name: '出题材料' }).click();
  await tool.getByRole('button', { name: '用已保存材料填写计划' }).click();
  await expect(generator).toContainText('return 0;');
  await tool.getByRole('tab', { name: '语言与标程' }).click();
  await expect(cpu).toHaveValue('1.001');
  await expect(tool.getByRole('textbox', { name: 'C++ 参考解法' })).toHaveText('saved reference');
  expect(writes).toHaveLength(1);
  expect(state.requests).toHaveLength(0);
});

test('structured build uses protocol units and retains sources for retry after a failed request', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', publishedAt: null }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  const builds: unknown[] = [];
  const job = {
    id: problemId,
    kind: 'BUILD',
    status: 'QUEUED',
    stage: 'QUEUED',
    rowVersion: 4,
    attempt: 1,
    createdAt: time,
    updatedAt: time,
    appliedAt: null,
  };
  const detail = {
    job,
    buildResult: null,
    proposal: null,
    errorCode: null,
    reportAvailable: false,
  };
  await page.route('**/authoring/jobs/*', (route) => success(route, detail));
  await page.route('**/authoring/jobs', (route) => {
    if (route.request().method() === 'GET')
      return success(route, { items: builds.length > 1 ? [job] : [] });
    builds.push(route.request().postDataJSON());
    if (builds.length === 1)
      return route.fulfill({
        status: 503,
        contentType: 'application/problem+json',
        headers: { 'X-Request-Id': requestId },
        body: JSON.stringify({
          type: 'about:blank',
          title: '服务暂时不可用',
          status: 503,
          code: 'SERVICE_UNAVAILABLE',
          meta: { requestId },
        }),
      });
    return success(route, detail);
  });
  await page.goto(`/admin/problems/${problemId}`);
  await page.getByRole('button', { name: '更多操作', exact: true }).click();
  await page.getByRole('menuitem', { name: /^自动出题/ }).click();
  const tool = page.getByRole('dialog', { name: '自动出题' });
  await tool.getByRole('tab', { name: '高级生成与验题' }).click();
  for (const name of ['生成器', '输入校验器', '独立核对解']) {
    await tool.getByRole('textbox', { name, exact: true }).fill('int main() {}');
  }
  await tool.getByRole('tab', { name: '语言与标程' }).click();
  await tool.getByLabel('CPU 时间（秒）').fill('0.25');
  await tool.getByLabel('内存（MiB）').fill('128');
  await tool.getByRole('textbox', { name: 'C++ 参考解法' }).fill('int main() {return 0;}');
  const wrong = tool.getByRole('textbox', { name: 'C++ 错误解法源码' });
  await wrong.fill('int main() {}');
  const run = tool.getByRole('button', { name: '生成并验题' });
  await run.click();
  await expect(tool.getByRole('alert')).toBeVisible();
  expect(builds[0]).toMatchObject({
    kind: 'BUILD',
    rowVersion: 4,
    input: {
      answerLanguageId: 'cpp',
      cases: [{ name: 'sample-1', oracle: true, sampleOrdinal: 1 }],
      languages: [
        {
          languageId: 'cpp',
          limits: { cpuNs: 250000000, clockNs: 3000000000, memoryBytes: 134217728 },
          referenceSource: 'int main() {return 0;}',
          wrongSolutions: [{ source: 'int main() {}', witnessCaseName: 'sample-1' }],
        },
      ],
    },
  });
  await expect(wrong).toHaveText('int main() {}');
  await run.click();
  await expect(tool.getByRole('button', { name: '取消任务' })).toBeVisible();
  expect(builds).toEqual([builds[0], builds[0]]);
  expect(state.requests).toEqual([]);
});

test('pasting sections preserves work, supports explicit replacement and saves the selected Markdown', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      visibility: 'PRIVATE',
      publishedAt: null,
      inputDescriptionMarkdown: '',
      outputDescriptionMarkdown: '',
    }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto('/admin/problems/' + problemId);
  const statement = page.getByRole('textbox', { name: '题目正文' });
  await page.getByRole('textbox', { name: '题目标题' }).press('Enter');
  await expect(statement).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: '加粗', exact: true }).click();
  await expect(statement.locator('strong')).toHaveText('题面');
  await expect(statement).toBeFocused();
  await page.keyboard.press('Tab');
  const input = page.getByRole('textbox', { name: '输入说明', exact: true });
  await expect(input).toBeFocused();
  await expect(page.getByRole('toolbar', { name: '题目正文格式' })).toBeHidden();
  await expect(page.getByRole('toolbar', { name: '输入说明格式' })).toBeVisible();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('textbox', { name: '输出说明', exact: true })).toBeFocused();
  await page.keyboard.press('Control+Shift+Enter');
  await expect(input).toBeFocused();
  await page.getByRole('button', { name: '粘贴题面' }).click();
  const paste = page.getByRole('dialog', { name: '粘贴题面' });
  const source =
    '## 题目描述\n新正文\n## 输入格式\n两个 **整数**\n## 输出格式\n一个整数\n## 数据范围\n小于 10';
  await paste.getByRole('textbox').fill(source);
  const body = paste.getByRole('checkbox', { name: /题目正文/ });
  await expect(body).not.toBeChecked();
  await body.press('Space');
  await expect(paste.getByRole('button', { name: '填入并覆盖 1 项' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(statement.locator('strong')).toHaveText('题面');
  await page.getByRole('button', { name: '继续粘贴' }).click();
  await expect(paste.getByRole('textbox')).toHaveValue(source);
  await expect(body).not.toBeChecked();
  await paste.getByRole('button', { name: '填入 3 项' }).click();
  await expect(page.getByRole('textbox', { name: '数据范围', exact: true })).toHaveText('小于 10');
  await expect(page.getByRole('button', { name: '添加提示' })).toBeVisible();
  await expect(
    page.getByRole('textbox', { name: '输入说明', exact: true }).locator('strong'),
  ).toHaveText('整数');
  await expect
    .poll(() => state.requests.at(-1)?.body)
    .toMatchObject({
      statementMarkdown: '**题面**',
      inputDescriptionMarkdown: '两个 **整数**',
      outputDescriptionMarkdown: '一个整数',
      constraintsMarkdown: '小于 10',
      samples: state.problem.samples,
    });
});

test('a blank private statement accepts typing immediately and resumes its selection and undo history', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      visibility: 'PRIVATE',
      publishedAt: null,
      statementMarkdown: '',
      samples: [],
    }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto('/admin/problems/' + problemId);
  const editor = page.getByRole('textbox', { name: '题目正文' });
  await expect(editor).toBeFocused();
  await page.keyboard.insertText('输入整数');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const stages = page.getByRole('toolbar', { name: '出题步骤' });
  await page.getByRole('button', { name: '程序配置', exact: true }).click();
  await stages.getByRole('button', { name: '题面', exact: true }).click();
  await expect(editor).toBeFocused();
  await page.keyboard.insertText('两个');
  await expect(editor).toHaveText('输入两个整数');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText('输入整数');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText('');
});

test('the next step focuses the first sample and paste only appends reviewed pairs', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', publishedAt: null, samples: [] }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto('/admin/problems/' + problemId);
  await page.getByRole('button', { name: '添加样例', exact: true }).click();
  const first = page.getByRole('textbox', { name: '样例 1输入' });
  await expect(first).toBeFocused();
  await first.fill('9');
  await page.getByRole('button', { name: '粘贴题面' }).click();
  const paste = page.getByRole('dialog', { name: '粘贴题面' });
  const source = paste.getByRole('textbox');
  await source.fill('## 输入样例 1\n123\n## 输出样例 2\n321');
  await expect(paste.getByRole('alert')).toContainText('编号应一致');
  await expect(paste.getByRole('button', { name: '填入题面' })).toBeDisabled();
  await source.fill('## 样例输入\n~~~text\n 2 3 \n\n~~~\n## 样例输出\n5\n## 样例解释\n2 + 3 = 5');
  const append = paste.getByRole('checkbox', { name: '追加 1 组样例' });
  await expect(append).not.toBeChecked();
  await append.press('Space');
  await paste.getByRole('button', { name: '填入 1 项' }).click();
  await expect(first).toHaveText('9');
  await expect(page.getByRole('textbox', { name: '样例 2输出' })).toHaveText('5');
  await expect
    .poll(() => state.requests.at(-1)?.body)
    .toMatchObject({
      samples: [
        { ordinal: 1, input: '9', output: '', explanationMarkdown: null },
        { ordinal: 2, input: ' 2 3 \n', output: '5', explanationMarkdown: '2 + 3 = 5' },
      ],
    });
});

test('applying pasted changes to a public problem remains a manual edit', async ({ page }) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/admin/problems/' + problemId);
  await page.getByRole('button', { name: '粘贴题面' }).click();
  const paste = page.getByRole('dialog', { name: '粘贴题面' });
  await paste.getByRole('textbox').fill('输入说明\n修订输入');
  await expect(paste.getByRole('button', { name: '填入题面' })).toBeDisabled();
  await paste.getByRole('checkbox', { name: /输入说明/ }).press('Space');
  await paste.getByRole('button', { name: '填入并覆盖 1 项' }).click();
  await expect(paste).toBeHidden();
  await expect(page.getByRole('button', { name: '粘贴题面' })).toBeFocused();
  await expect(page.getByRole('textbox', { name: '输入说明', exact: true })).toHaveText('修订输入');
  await expect(page.getByRole('textbox', { name: '输出说明', exact: true })).toHaveText('输出');
  await page.getByRole('button', { name: '删除样例 1' }).click();
  await expect(page.getByRole('button', { name: '撤销删除' })).toBeVisible();
  await expect(page.getByRole('button', { name: '添加样例' })).toBeFocused();
  await page.getByRole('button', { name: '撤销删除' }).press('Enter');
  await expect(page.getByRole('textbox', { name: '样例 1输入' })).toBeFocused();
  await expect(page.getByRole('textbox', { name: '样例 1输入' })).toHaveText('1 2');
  expect(state.requests).toEqual([]);
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() => state.requests.at(-1)?.body)
    .toMatchObject({
      inputDescriptionMarkdown: '修订输入',
      samples: state.problem.samples,
    });
});

test('the workbench focuses new and copied sample inputs and retains edited content', async ({
  page,
}) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 640, height: 720 });
  await page.goto(`/admin/problems/${problemId}`);
  await page.getByRole('button', { name: '添加样例' }).press('Enter');
  const added = page.getByRole('textbox', { name: '样例 2输入' });
  await expect(added).toBeFocused();
  await expect(added).toBeInViewport({ ratio: 1 });
  const emptyMessage = page.getByText('请填写输入或输出，或删除这组样例。');
  await expect(emptyMessage).toBeHidden();
  const outputTools = page.getByRole('toolbar', { name: '样例 2输出工具' });
  await added.press('Tab');
  await expect(outputTools.getByRole('button', { name: '显示空白字符' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(outputTools.getByRole('button', { name: '复制输出' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: '样例 2输出' })).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Shift+Enter');
  await expect(added).toBeFocused();
  await added.press('ControlOrMeta+Enter');
  await expect(page.getByRole('textbox', { name: '样例 2输出' })).toBeFocused();
  await expect(emptyMessage).toBeHidden();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.getByRole('textbox', { name: '样例 2解释' })).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(emptyMessage).toBeVisible();
  await added.fill('new input');
  await expect(emptyMessage).toBeHidden();
  await page.getByRole('button', { name: '将样例 2复制为新样例' }).press('Enter');
  const copy = page.getByRole('textbox', { name: '样例 3输入' });
  await expect(copy).toBeFocused();
  await expect(copy).toContainText('new input');
  await expect(added).toContainText('new input');
  await page.getByRole('button', { name: '删除样例 3' }).click();
  await expect(copy).toHaveCount(0);
  await expect(added).toBeFocused();
  await expect(added).toContainText('new input');
  await page.getByRole('button', { name: '撤销删除' }).click();
  await expect(copy).toBeFocused();
  await expect(copy).toContainText('new input');
  await page.getByRole('button', { name: '删除样例 3' }).click();
  await expect(added).toBeFocused();
  await page.getByRole('button', { name: '上移样例 2' }).press('Enter');
  const down = page.getByRole('button', { name: '下移样例 1' });
  await expect(down).toBeFocused();
  await expect(page.getByRole('textbox', { name: '样例 1输入' })).toContainText('new input');
  await down.press('Enter');
  await expect(page.getByRole('button', { name: '上移样例 2' })).toBeFocused();
  await expect(added).toContainText('new input');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  expect(state.requests).toHaveLength(0);
});

test('desktop stage navigation restores the reading position of a long statement after visiting languages', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      statementMarkdown: Array.from({ length: 45 }, (_, index) => `第 ${index + 1} 段题面。`).join(
        '\n\n',
      ),
    }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/problems/${problemId}`);
  const nav = page.getByRole('navigation', { name: '工作台分区' });
  const basics = nav.getByRole('button', { name: '题面', exact: true });
  const language = page.getByRole('button', { name: '程序配置', exact: true });
  const languageSection = page.getByRole('region', { name: '题目语言配置', exact: true });
  const properties = page.getByRole('group', { name: '题目属性', exact: true });
  const samples = properties.getByRole('button', { name: '样例', exact: true });
  const index = nav.getByRole('toolbar', { name: '出题步骤' });
  await expect(index).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(index.getByRole('button', { name: '样例', exact: true })).toHaveCount(0);
  await expect(samples).toHaveAccessibleDescription('1 组');
  await expect(basics).toHaveAttribute('aria-current', 'location');
  await expect(languageSection).toBeHidden();
  const consoleRail = page.getByRole('banner');
  await expect
    .poll(() => consoleRail.evaluate((node) => node.scrollWidth - node.clientWidth))
    .toBeLessThanOrEqual(1);
  const title = page.getByRole('textbox', { name: '题目标题' });
  const statement = page.getByRole('textbox', { name: '题目正文' });
  const sampleOutput = page.getByRole('textbox', { name: '样例 1输出', exact: true });
  await expect(consoleRail.getByRole('navigation', { name: '工作台分区' })).toHaveCount(0);
  await expect(consoleRail.getByRole('button', { name: '自动出题' })).toHaveCount(0);
  const editor = page.getByRole('main');
  await expect(editor.getByRole('toolbar', { name: '出题步骤' })).toBeVisible();
  const tools = await nav.boundingBox();
  const titleBox = await title.boundingBox();
  const body = await statement.boundingBox();
  if (!tools || !titleBox || !body) throw new Error('Missing problem controls');
  expect(tools.y + tools.height).toBeLessThanOrEqual(titleBox.y);
  expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(body.y);
  await expect(page.getByRole('complementary', { name: '题目设置' })).toHaveCount(0);
  await expect(page.getByText('下一步', { exact: true })).toHaveCount(0);
  await title.click();
  await page.mouse.wheel(0, 10000);
  await expect(sampleOutput).toBeInViewport();
  await expect(title).not.toBeInViewport();
  await expect(basics).toHaveAttribute('aria-current', 'location');
  await expect(languageSection).toBeHidden();
  await expect(nav).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      editor.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop),
    )
    .toBeLessThanOrEqual(1);
  const scrollTop = () => editor.evaluate((element) => element.scrollTop);
  const previousPosition = await scrollTop();
  expect(previousPosition).toBeGreaterThan(0);

  await basics.press('ArrowRight');
  await expect(index.getByRole('button', { name: '测试数据' })).toBeFocused();
  await language.focus();
  await expect(basics).toHaveAttribute('aria-current', 'location');
  await page.keyboard.press('Enter');
  await expect(language).toHaveAttribute('aria-current', 'location');
  await expect(languageSection).toBeFocused();
  await expect(languageSection.getByRole('textbox', { name: 'C++ 起始代码' })).toBeInViewport();
  await expect(title).toBeHidden();
  await expect(properties).toBeHidden();
  await expect(statement).toBeHidden();
  await expect(sampleOutput).toBeHidden();
  await index.getByRole('button', { name: '测试数据' }).press('ArrowLeft');
  await expect(basics).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(basics).toHaveAttribute('aria-current', 'location');
  await expect(languageSection).toBeHidden();
  await expect.poll(scrollTop).toBe(previousPosition);
  await expect(sampleOutput).toBeInViewport();
  await expect(title).not.toBeInViewport();
  await nav.hover();
  await page.mouse.wheel(0, -10000);
  await expect(title).toBeInViewport();
  await samples.click();
  await expect(sampleOutput).toBeInViewport();
  await expect(basics).toHaveAttribute('aria-current', 'location');
  expect(state.requests).toEqual([]);
});

test('an author retries a failed check, calibrates an eligible language and reviews before publishing', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      visibility: 'PRIVATE',
      publishedAt: null,
      allowedLanguages: [
        { id: 'c', displayName: 'C', starterCode: 'int main() {}' },
        { id: 'cpp', displayName: 'C++', starterCode: 'int main() {}' },
      ],
    }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  let stage: 'unavailable' | 'calibration' | 'ready' = 'unavailable';
  await page.route(`**/api/admin/problems/${problemId}/limits`, (route) =>
    success(route, {
      languages: [
        {
          languageId: 'c',
          limitSource: null,
          cpuNs: null,
          memoryBytes: null,
          clockNs: null,
          calibrationId: null,
          cpuCapped: false,
          memoryCapped: false,
          unavailableReason: 'NO_CALIBRATION',
        },
        {
          languageId: 'cpp',
          limitSource: null,
          cpuNs: null,
          memoryBytes: null,
          clockNs: null,
          calibrationId: null,
          cpuCapped: false,
          memoryCapped: false,
          unavailableReason: 'NO_LIMIT_MODEL',
        },
      ],
    }),
  );
  await page.route(`**/api/admin/problems/${problemId}/publish-check`, (route) => {
    if (stage === 'unavailable')
      return route.fulfill({
        status: 503,
        contentType: 'application/problem+json',
        headers: { 'X-Request-Id': requestId },
        body: JSON.stringify({
          type: 'about:blank',
          title: '服务暂时不可用',
          status: 503,
          code: 'SERVICE_UNAVAILABLE',
          meta: { requestId },
        }),
      });
    const sharedChecks = ['CONTENT', 'SAMPLES', 'TEST_DATA'].map((code) => ({
      code,
      passed: true,
      message: code,
    }));
    const languageChecks = (online: boolean, calibrated: boolean) => [
      { code: 'LANGUAGE', passed: true, message: '允许该语言' },
      { code: 'ONLINE_JUDGE_NODE', passed: online, message: online ? '节点在线' : '没有在线节点' },
      { code: 'CALIBRATION', passed: calibrated, message: calibrated ? '限制有效' : '需要标定' },
    ];
    const ready = stage === 'ready';
    return success(route, {
      ready,
      checks: [...sharedChecks, ...languageChecks(true, ready)],
      languages: [
        { languageId: 'c', ready: false, checks: languageChecks(false, false) },
        { languageId: 'cpp', ready, checks: languageChecks(true, ready) },
      ],
    });
  });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`/admin/problems/${problemId}`);
  const nav = page.getByRole('navigation', { name: '工作台分区' });
  const review = page.getByRole('region', { name: '检查与公开' });
  const inspect = page.getByRole('button', { name: '公开检查', exact: true });
  await expect(inspect).toHaveAccessibleDescription('检查失败');
  await inspect.press('Enter');
  await expect(review.getByRole('alert')).toBeVisible();
  stage = 'calibration';
  await review.getByRole('button', { name: '重新检查' }).press('Enter');
  await expect(review.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const calibrate = nav.getByRole('button', { name: '运行限制', exact: true });
  await expect(calibrate).toHaveAccessibleDescription('未设置');
  await calibrate.press('Enter');
  await expect(calibrate).toHaveAttribute('aria-current', 'location');
  await expect(review).toBeHidden();
  const calibration = page.getByRole('region', { name: '运行限制', exact: true });
  await expect(calibration.getByRole('button', { name: '保存限制' })).toBeEnabled();
  await calibration.getByRole('button', { name: '单独设置 C++' }).click();
  await expect(calibration.getByRole('button', { name: /覆盖语言$/ })).toContainText('C++');
  await calibration.getByRole('button', { name: '用标程标定' }).click();
  await expect(calibration.getByRole('textbox', { name: 'C++ 参考程序编辑器' })).toBeEditable();
  await nav.getByRole('button', { name: '题面', exact: true }).click();
  await expect(calibration).toBeHidden();
  stage = 'ready';
  await page.reload();
  await expect(inspect).toHaveAccessibleDescription('可以公开');
  await inspect.press('Enter');
  await expect(review.getByRole('listitem').filter({ hasText: '节点在线' })).toBeHidden();
  await review.getByRole('button', { name: /^已满足 \d+ 项公开条件/ }).press('Enter');
  await expect(review.getByText('2 组测试数据 · 可作答语言 C++')).toBeVisible();
  await expect(review.getByRole('listitem').filter({ hasText: '节点在线' })).toContainText(
    'C++ · 节点在线',
  );
  await expect(review.getByRole('button', { name: '公开题目', exact: true })).toBeEnabled();
  await expect(nav).toBeVisible();
  expect(state.requests).toHaveLength(0);
});

for (const visibility of ['PRIVATE', 'PUBLIC'] as const) {
  test(`@core ${visibility} reopening a cached problem preserves another admin's statement and samples`, async ({
    page,
    browser,
  }) => {
    const state = {
      problem: adminProblem({ visibility, publishedAt: visibility === 'PUBLIC' ? time : null }),
      requests: [] as { method: string; path: string; body: unknown }[],
    };
    await page.clock.install();
    await mockBackend(page, state);
    await page.route('**/api/admin/problems?**', (route) =>
      success(
        route,
        { items: [{ ...state.problem, hasTestData: true }] },
        {
          pagination: { kind: 'page', page: 1, size: 20, totalElements: 1, totalPages: 1 },
        },
      ),
    );
    const url = '/admin/problems/' + problemId;
    await page.goto(url);
    await expect(page.getByLabel('题目标题')).toHaveValue(state.problem.title);
    await page
      .getByRole('navigation', { name: '管理主导航' })
      .getByRole('link', { name: '题目', exact: true })
      .click();
    const reopen = page.getByRole('link', { name: state.problem.title, exact: true });
    await expect(reopen).toBeVisible();

    const other = await browser.newPage();
    try {
      await mockBackend(other, state, 'd0e35399-6487-4ac8-8138-8d5bd60eb003');
      await other.goto(url);
      const title = other.getByLabel('题目标题');
      await title.fill('');
      for (const [field, text] of [
        ['题目正文', '求两个数的积'],
        ['样例 1输出', '2'],
      ] as const) {
        const editor = other.getByRole('textbox', { name: field, exact: true });
        await editor.press('ControlOrMeta+a');
        await other.keyboard.insertText(text);
      }
      await title.fill('乘法');
      await title.press('ControlOrMeta+s');
      await expect.poll(() => state.problem.title).toBe('乘法');
    } finally {
      await other.close();
    }
    const latest = state.problem;
    expect(latest.statementMarkdown).toBe('求两个数的积');
    expect(latest.samples[0]?.output).toBe('2');
    // 在同一 SPA 中重新进入，让旧的详情缓存超过默认新鲜期。
    await page.clock.fastForward(31_000);
    const read = page.waitForResponse((response) => response.url().endsWith('/api' + url));
    await reopen.click();
    await read;
    await page.getByRole('button', { name: '添加提示' }).click();
    await page.getByRole('textbox', { name: '提示', exact: true }).click();
    await page.keyboard.insertText('注意溢出');
    if (visibility === 'PUBLIC') await page.getByRole('button', { name: '保存题面并生效' }).click();
    await expect
      .poll(() => state.requests.at(-1)?.body)
      .toMatchObject({
        rowVersion: latest.rowVersion,
        title: latest.title,
        statementMarkdown: latest.statementMarkdown,
        samples: latest.samples,
        hintMarkdown: '注意溢出',
      });
    await expect(page.getByLabel('题目标题')).toHaveValue(latest.title);
    await expect(page.getByRole('textbox', { name: '样例 1输出' })).toHaveText('2');
  });
}

test('@core an autosave conflict keeps local edits and asks before leaving until the latest version is loaded', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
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
    .getByRole('navigation', { name: '管理主导航' })
    .getByRole('link', { name: '题目', exact: true })
    .click();
  const leave = page.getByRole('dialog', { name: '离开前确认未提交内容' });
  await expect(leave).toContainText('题目修改尚未保存。');
  await leave.getByRole('button', { name: '留在工作台' }).click();
  await expect(title).toHaveValue('当前窗口的修改');

  const compare = page.getByRole('button', { name: '对比修改' });
  const dialog = page.getByRole('dialog', { name: '对比题面修改' });
  await compare.press('Enter');
  await expect(dialog).toContainText('当前窗口的修改');
  await expect(dialog).toContainText('其他窗口的修改');
  await expect(dialog.getByRole('button', { name: '同步最新版本' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(compare).toBeFocused();
  await expect(title).toHaveValue('当前窗口的修改');
  await title.press('ControlOrMeta+s');
  await page.clock.fastForward(1_000);
  expect(state.requests.filter((request) => request.method === 'PATCH')).toHaveLength(1);
  await compare.click();
  await dialog.getByRole('radio', { name: /使用服务端/ }).press('Space');
  await dialog.getByRole('button', { name: '放弃 1 项本地修改并应用' }).click();
  await expect(title).toHaveValue('其他窗口的修改');
  await expect(page.getByText('服务端已有更新，本地内容仍保留')).toHaveCount(0);
  await title.fill('合并后的修改');
  await expect.poll(() => state.problem.title).toBe('合并后的修改');
  expect(state.problem.rowVersion).toBe(6);
  expect(pageErrors).toEqual([]);
});

test('@core comparing a private draft preserves independent edits and uses the new version', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', publishedAt: null }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto('/admin/problems/' + problemId);
  const title = page.getByRole('textbox', { name: '题目标题' });
  await expect(title).toHaveValue('已公开题目');
  state.problem = adminProblem({
    visibility: 'PRIVATE',
    publishedAt: null,
    hintMarkdown: '新提示',
    rowVersion: 5,
  });
  await title.fill('我的新标题');
  await page.getByRole('button', { name: '对比修改' }).click();
  const dialog = page.getByRole('dialog', { name: '对比题面修改' });
  await expect(
    dialog.getByRole('radiogroup', { name: /题目标题/ }).getByRole('radio', { name: /保留本地/ }),
  ).toBeChecked();
  await expect(
    dialog.getByRole('radiogroup', { name: /提示/ }).getByRole('radio', { name: /使用服务端/ }),
  ).toBeChecked();
  await dialog.getByRole('button', { name: '合并到题面' }).click();
  await expect(title).toHaveValue('我的新标题');
  await expect(page.getByRole('textbox', { name: '提示', exact: true })).toHaveText('新提示');
  await expect
    .poll(() => state.requests.at(-1)?.body)
    .toMatchObject({
      title: '我的新标题',
      hintMarkdown: '新提示',
      rowVersion: 5,
    });
  expect(state.problem.rowVersion).toBe(6);
});

test('an admin can take a public problem back to private', async ({ page }) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}?panel=publish`);

  const dialog = page.getByRole('region', { name: '公开设置' });
  await expect(dialog.getByText('转为私有后保留已有提交记录。')).toBeVisible();
  const trigger = dialog.getByRole('button', { name: '取消公开', exact: true });
  await trigger.press('Enter');
  const confirm = page.getByRole('dialog', { name: `取消公开「${state.problem.title}」` });
  await expect(confirm).toContainText('已有提交记录保留');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  expect(state.requests.some((item) => item.path.endsWith('/unpublish'))).toBe(false);
  await trigger.click();
  await confirm.getByRole('button', { name: '确认取消公开' }).click();

  await expect
    .poll(() => state.requests.find((item) => item.path.endsWith('/unpublish')))
    .toBeTruthy();
  expect(state.requests.find((item) => item.path.endsWith('/unpublish'))?.body).toEqual({
    rowVersion: 4,
  });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '公开检查', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: '检查与公开' })
      .getByRole('button', { name: '公开题目', exact: true }),
  ).toBeVisible();
});

test('a public data edit clears the old readiness while the next check is pending or failed', async ({
  page,
}, testInfo) => {
  const state = {
    problem: adminProblem({ testData: privateProblem(['01'], digest).testData }),
    requests: [],
  };
  await mockBackend(page, state);
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let fail = false;
  await page.route('**/test-data/files/*?digest=*', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'X-Request-Id': requestId },
      body: Buffer.from(route.request().url().includes('.in?') ? '12' : '34'),
    }),
  );
  await page.route('**/publish-check', async (route) => {
    const ready = state.problem.testData.digest === digest;
    if (!ready) await pending;
    if (fail) return route.abort();
    const checks = [{ code: 'CALIBRATION', passed: ready, message: ready ? '限制有效' : '待设置' }];
    return success(route, { ready, checks, languages: [{ languageId: 'cpp', ready, checks }] });
  });
  await page.route(`**/api/admin/problems/${problemId}/test-data`, (route) => {
    state.problem = adminProblem({
      updatedAt: '2026-10-07T01:01:00Z',
      testData: privateProblem(['01', '02'], 'b'.repeat(64)).testData,
    });
    return success(route, state.problem.testData);
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const published = page.getByRole('link', { name: /查看已公开题面/ });
  const settings = page.getByRole('button', { name: '公开设置', exact: true });
  await expect(published).toHaveText('已公开');
  // 题目重读前后分别命中已失效的缓存和新的查询键，两次都不能回显绿色的旧结论。
  let releaseProblem = () => {};
  const reading = new Promise<void>((resolve) => {
    releaseProblem = resolve;
  });
  await page.route(`**/api/admin/problems/${problemId}`, async (route) => {
    await reading;
    await success(route, state.problem);
  });
  await page.getByRole('button', { name: '手写测试点' }).click();
  await page.getByLabel('测试点名称').press('Enter');
  await page.getByRole('textbox', { name: '02.in' }).fill('12');
  await page.getByRole('textbox', { name: '02.out' }).fill('34');
  await page.keyboard.press('ControlOrMeta+s');
  await page.getByRole('button', { name: '保存并沿用限制' }).click();
  await expect(published).toHaveText('已公开 · 正在核对');
  releaseProblem();
  await expect(page.getByText(/已保存 2 组测试数据/)).toBeVisible();
  await expect(published).toHaveText('已公开 · 正在核对');
  await expect(settings).toHaveAccessibleDescription('已公开 · 正在核对');
  await page.screenshot({ path: testInfo.outputPath('checking.png') });
  release();
  await expect(published).toHaveText('已公开 · 暂不可作答');
  await settings.press('Enter');
  const recheck = page.getByRole('button', { name: '重新检查' });
  fail = true;
  await recheck.press('Enter');
  await expect(published).toHaveText('已公开 · 检查失败');
  await expect(published).toHaveAttribute('href', '/problems/published');
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(published).toHaveAccessibleName('查看已公开题面，检查失败');
  await expect(published).toBeInViewport({ ratio: 1 });
  fail = false;
  await recheck.press('Enter');
  await expect(published).toHaveAccessibleName('查看已公开题面，暂不可作答');
});

test('@core private ZIP conflict reloads the new files and requires a fresh confirmation', async ({
  page,
}) => {
  const state = { problem: privateProblem(['01'], digest), requests: [] };
  const updated = 'c'.repeat(64);
  const writes: string[] = [];
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/test-data`, (route) => {
    const request = route.request();
    expect(request.method()).toBe('PUT');
    expect(request.headers()['x-reuse-limits']).toBeUndefined();
    writes.push(request.headers()['x-test-data-base'] ?? '');
    if (writes.length === 1) {
      state.problem = privateProblem(['02', '03'], updated);
      return route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        headers: { 'X-Request-Id': requestId },
        json: {
          type: 'about:blank',
          title: '测试数据已更新',
          status: 409,
          code: 'TEST_DATA_CHANGED',
          meta: { requestId },
        },
      });
    }
    state.problem = privateProblem(['04'], 'b'.repeat(64));
    return success(route, state.problem.testData);
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  await page.getByRole('button', { name: 'ZIP 导入', exact: true }).click();
  const choose = () =>
    page.getByLabel('测试数据 ZIP').setInputFiles({
      name: 'data.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('PK'),
    });
  const dialog = page.getByRole('dialog', { name: '替换测试数据' });
  const confirm = dialog.getByRole('button', { name: '确认导入' });
  await choose();
  await expect(dialog).toContainText('现有 1 组');
  await confirm.click();
  await expect(page.getByText(/重新选择 ZIP/)).toBeVisible();
  await expect(page.getByText(/· 2 组 ·/)).toBeVisible();
  await choose();
  await expect(dialog).toContainText('现有 2 组');
  expect(writes).toEqual([digest]);
  await confirm.click();
  await expect(page.getByRole('button', { name: '查看测试点' })).toBeVisible();
  expect(writes).toEqual([digest, updated]);
});

test('replacing the test data uses PUT and detects a mismatched refresh', async ({ page }) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);

  await page.getByRole('button', { name: 'ZIP 导入', exact: true }).click();
  await expect(page.getByText('当前测试数据', { exact: true })).toBeVisible();
  await page.getByLabel('测试数据 ZIP').setInputFiles({
    name: 'data.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('PK'),
  });
  const confirm = page.getByRole('dialog', { name: '导入公开题目的测试数据' });
  await expect(confirm).toContainText('data.zip');
  await expect(confirm).toContainText('作为手动限制与新数据同时生效');
  expect(state.requests.filter((item) => item.method === 'PUT')).toHaveLength(0);
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirm).toBeHidden();
  expect(state.requests.filter((item) => item.method === 'PUT')).toHaveLength(0);

  const archive = await page.evaluateHandle(() => {
    const files = new DataTransfer();
    files.items.add(new File(['PK'], 'replacement.zip', { type: 'application/zip' }));
    return files;
  });
  await page.getByRole('region', { name: 'ZIP 拖放区' }).dispatchEvent('drop', {
    dataTransfer: archive,
  });
  await archive.dispose();
  await expect(confirm).toContainText('replacement.zip');
  expect(state.requests.filter((item) => item.method === 'PUT')).toHaveLength(0);
  await confirm.getByRole('button', { name: '导入并沿用限制', exact: true }).click();

  await expect.poll(() => state.requests.find((item) => item.method === 'PUT')).toBeTruthy();
  expect(state.requests.find((item) => item.method === 'PUT')?.path).toBe(
    `/api/admin/problems/${problemId}/test-data`,
  );
  await expect(page.getByText(/请重新设置运行限制/)).toHaveCount(0);
  // 这里的 GET 仍返回原来的两组，不能让用户误以为标定将使用刚上传的三组。
  await expect(page.getByText(/当前显示的数据与本次导入结果不一致/)).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: '测试数据', exact: true })
      .getByRole('button', { name: '设置运行限制' }),
  ).toHaveCount(0);
});

for (const { source, outcome } of [
  { source: 'handwriting', outcome: 'confirmed' },
  { source: 'handwriting', outcome: 'missing method' },
  { source: 'handwriting', outcome: 'hidden base' },
  { source: 'handwriting', outcome: 'newer data' },
  { source: 'handwriting', outcome: 'read interrupted' },
  { source: 'handwriting', outcome: 'limit conflict' },
  { source: 'handwriting', outcome: 'problem conflict' },
  { source: 'ZIP', outcome: 'limit conflict' },
  { source: 'ZIP', outcome: 'same digest' },
  { source: 'ZIP', outcome: 'limits draft' },
] as const) {
  test(`reusing public limits with ${source} · ${outcome}`, async ({ page }) => {
    const state = {
      problem: adminProblem({ testData: privateProblem(['01'], digest).testData }),
      requests: [],
    };
    await mockBackend(page, state);
    const zip = source === 'ZIP';
    const retry = outcome === 'limit conflict' || outcome === 'problem conflict';
    const method = zip ? 'PUT' : 'PATCH';
    const nextDigest = 'b'.repeat(64);
    const changedId = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65773';
    const writes: string[] = [];
    let offline = outcome === 'read interrupted';
    await page.route(`**/api/admin/problems/${problemId}`, (route) => {
      if (offline && writes.length) return route.abort('failed');
      if (outcome === 'newer data' && writes.length)
        state.problem.testData = privateProblem(['03'], 'c'.repeat(64)).testData;
      return success(route, state.problem);
    });
    await page.route('**/test-data/files/*?digest=*', (route) =>
      route.fulfill({
        contentType: 'application/octet-stream',
        headers: { 'X-Request-Id': requestId },
        body: Buffer.from(route.request().url().includes('.in?') ? '12' : '34'),
      }),
    );
    await page.route(`**/api/admin/problems/${problemId}/test-data`, (route) => {
      const request = route.request();
      const headers = request.headers();
      expect(headers['x-test-data-base']).toBe(digest);
      expect(headers['x-reuse-limits']).toBe(writes.length ? changedId : problemId);
      expect(headers['x-csrf-token']).toBeTruthy();
      if (zip) expect(headers['content-type']).toContain('multipart/form-data; boundary=');
      else expect(request.postDataJSON()).toMatchObject({ baseDigest: digest });
      writes.push(request.method());
      if (retry && writes.length === 1)
        return route.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          headers: { 'X-Request-Id': requestId },
          json: {
            type: 'about:blank',
            title: '限制已更新',
            status: 409,
            code: outcome === 'limit conflict' ? 'JUDGING_STATE_CONFLICT' : 'TEST_DATA_CHANGED',
            meta: { requestId },
          },
        });
      if (outcome !== 'same digest')
        state.problem.testData = privateProblem(['01', '02'], nextDigest).testData;
      return success(route, state.problem.testData);
    });
    await page.route(`**/api/admin/problems/${problemId}/limits`, (route) => {
      expect(route.request().method()).toBe('GET');
      const conflict = retry && writes.length;
      return success(route, {
        languages: [
          {
            languageId: 'cpp',
            limitSource: outcome === 'hidden base' ? 'DERIVED' : 'BASE',
            method:
              outcome === 'missing method'
                ? undefined
                : state.problem.testData.digest === digest
                  ? 'BENCHMARK'
                  : 'MANUAL',
            calibrationId: conflict ? changedId : problemId,
            cpuNs: conflict ? 2000000000 : 1250500000,
            memoryBytes: 134217728,
            clockNs: 5000000000,
            cpuCapped: false,
            memoryCapped: false,
            unavailableReason: null,
          },
        ],
      });
    });

    await page.goto(`/admin/problems/${problemId}?panel=test-data`);
    const chooseZip = () =>
      page.getByLabel('测试数据 ZIP').setInputFiles({
        name: 'data.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from('PK'),
      });
    if (outcome === 'limits draft') {
      await page.getByRole('button', { name: '运行限制', exact: true }).click();
      await page.getByRole('textbox', { name: 'CPU 时间' }).fill('2000');
      await page.getByRole('button', { name: '测试数据', exact: true }).click();
    }
    if (zip) {
      await page.getByRole('button', { name: 'ZIP 导入', exact: true }).click();
      await chooseZip();
    } else {
      await page.getByRole('button', { name: '手写测试点' }).click();
      await page.getByLabel('测试点名称').press('Enter');
      await page.getByRole('textbox', { name: '02.in' }).fill('12');
      await page.getByRole('textbox', { name: '02.out' }).fill('34');
      await page.keyboard.press('ControlOrMeta+s');
    }
    const confirm = page.getByRole('dialog', { name: /公开题目的测试数据/ });
    const action = confirm.getByRole('button', { name: zip ? '导入并沿用限制' : '保存并沿用限制' });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole('checkbox')).toHaveCount(0);
    if (outcome === 'missing method' || outcome === 'limits draft' || outcome === 'hidden base') {
      await expect(confirm).toContainText(
        outcome === 'hidden base'
          ? '重新设置基准'
          : outcome === 'missing method'
            ? '请先设置运行限制'
            : '未保存的限制草稿',
      );
      await expect(action).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(confirm).toBeHidden();
      expect(writes).toEqual([]);
      return;
    }

    await expect(confirm).toContainText('C++');
    await expect(confirm).toContainText('1250.5 ms');
    await expect(confirm).toContainText('128 MiB');
    await expect(confirm).toContainText('5000 ms');
    await expect(confirm).toContainText('原标定结论不适用于新数据');
    expect(writes).toEqual([]);
    if (outcome === 'confirmed') {
      await page.setViewportSize({ width: 320, height: 600 });
      await expect(action).toBeInViewport({ ratio: 1 });
      expect(await confirm.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
        1,
      );
    }
    await action.press('Enter');
    await expect(confirm).toBeHidden();
    if (retry) {
      await expect(page.getByText(/限制已更新/)).toBeVisible();
      expect(writes).toEqual([method]);
      expect(state.problem.testData.digest).toBe(digest);
      if (zip) await chooseZip();
      else {
        await expect(page.getByRole('textbox', { name: '02.out' })).toContainText('34');
        await page.keyboard.press('ControlOrMeta+s');
      }
      await expect(confirm).toContainText('2000 ms');
      await action.click();
    }
    if (outcome === 'read interrupted') {
      await expect(page.getByText('暂时无法核对最新题目')).toBeVisible();
      offline = false;
      await page.getByRole('button', { name: '重新加载' }).click();
      await expect(page.getByRole('button', { name: '保存修改' })).toHaveCount(0);
    }
    if (outcome === 'newer data') await expect(page.getByText(/测试数据已再次变化/)).toBeVisible();
    else if (outcome === 'same digest') {
      await expect(page.getByText(/内容与原测试数据一致/)).toBeVisible();
      await expect(page.getByText(/已沿用运行限制/)).toHaveCount(0);
    } else {
      await expect(page.getByText(/已沿用运行限制/)).toBeVisible();
      await expect(page.getByRole('button', { name: '保存修改' })).toHaveCount(0);
    }
    await expect(page.getByText(/请重新设置运行限制/)).toHaveCount(0);
    if (zip) await expect(page.getByRole('button', { name: '查看测试点' })).toBeVisible();
    expect(writes).toEqual(retry ? [method, method] : [method]);
    if (outcome === 'confirmed') {
      await page.reload();
      await expect(page.getByRole('button', { name: '查看运行限制', exact: true })).toBeEnabled();
      await expect(page.getByRole('button', { name: '设置运行限制', exact: true })).toHaveCount(0);
    }
  });
}

test('follows a failed language check to matching nodes and can clear the filter', async ({
  page,
}) => {
  const allowedLanguages = Array.from({ length: 12 }, (_, i) => ({
    id: 'lang-' + i,
    displayName: '语言 ' + i,
    starterCode: '',
  }));
  const problem = adminProblem({ visibility: 'PRIVATE', publishedAt: null, allowedLanguages });
  await mockBackend(page, { problem, requests: [] });
  await page.route('**/api/admin/languages', (route) =>
    success(route, {
      items: allowedLanguages.map((l) => ({ ...l, solutionPrefix: '\n', updatedAt: time })),
    }),
  );
  await page.route('**/publish-check', (route) =>
    success(route, {
      ready: true,
      checks: [
        'CONTENT',
        'SAMPLES',
        'LANGUAGE',
        'TEST_DATA',
        'CALIBRATION',
        'ONLINE_JUDGE_NODE',
      ].map((code) => ({ code, passed: true, message: code })),
      languages: allowedLanguages.map(({ id }) => ({
        languageId: id,
        ready: id !== 'lang-1',
        checks: [
          {
            code: 'ONLINE_JUDGE_NODE',
            passed: id !== 'lang-1',
            message: id === 'lang-1' ? '无在线节点' : '节点在线',
          },
        ],
      })),
    }),
  );
  await page.route('**/api/admin/judging/judge-nodes', (route) =>
    success(route, {
      items: [
        { nodeId: 'offline', languages: ['lang-1'], online: false, lastSeenAt: time },
        {
          nodeId: 'online',
          languages: allowedLanguages.map((l) => l.id).filter((id) => id !== 'lang-1'),
          online: true,
          lastSeenAt: time,
        },
      ],
    }),
  );
  await page.setViewportSize({ width: 360, height: 660 });
  await page.goto(`/admin/problems/${problemId}?panel=publish`);
  const search = page.getByRole('searchbox', { name: '筛选检查语言' });
  await search.fill('lang-11');
  const checks = page.getByRole('list', { name: '各语言检查' });
  await expect(checks.getByRole('listitem')).toHaveCount(1);
  await expect(checks).toContainText('语言 11');
  await search.fill('lang-1');
  await expect(checks.getByRole('listitem')).toHaveCount(3);
  await search.fill('无在线节点');
  await expect(checks.getByRole('listitem')).toHaveCount(1);
  await checks.getByRole('button', { name: /语言 1 · 无在线节点/ }).click();
  await page.getByRole('button', { name: '查看 语言 1 判题节点' }).click();
  const nodes = page.getByRole('list', { name: '判题节点列表' });
  await expect(nodes.getByRole('listitem')).toHaveCount(1);
  await expect(nodes).toContainText('offline');
  await expect(page).toHaveURL((url) => url.searchParams.get('nodeLanguage') === 'lang-1');
  const picker = page.getByRole('button', { name: /按判题语言筛选节点/ });
  await picker.click();
  await page.getByRole('searchbox', { name: '搜索语言标识' }).fill('lang-11');
  await page.getByRole('option', { name: /lang-11/ }).click();
  await expect(nodes).toContainText('online');
  await expect(nodes).not.toContainText('offline');
  await picker.click();
  await page.getByRole('option', { name: /全部语言/ }).click();
  await expect(nodes.getByRole('listitem')).toHaveCount(2);
  await expect(page).toHaveURL((url) => !url.searchParams.has('nodeLanguage'));
  await page.getByRole('link', { name: '返回题目检查' }).click();
  await expect(search).toBeVisible();
});

test('diagnoses an offline judge node and returns to the same problem check', async ({ page }) => {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', publishedAt: null }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.route('**/publish-check', (route) =>
    success(route, {
      ready: false,
      checks: [
        ...['CONTENT', 'SAMPLES', 'LANGUAGE', 'TEST_DATA', 'CALIBRATION'].map((code) => ({
          code,
          passed: true,
          message: code,
        })),
        {
          code: 'ONLINE_JUDGE_NODE',
          passed: false,
          message: '当前没有在线判题节点。',
        },
      ],
    }),
  );
  let online = false;
  let unavailable = false;
  await page.route('**/api/admin/judging/judge-nodes', (route) =>
    unavailable
      ? route.abort('failed')
      : success(route, {
          items: [
            { nodeId: 'judge-test', languages: ['cpp', 'c', 'cpp'], lastSeenAt: time, online },
            { nodeId: 'judge-archive', languages: ['pypy'], lastSeenAt: time, online: false },
          ],
        }),
  );
  await page.setViewportSize({ width: 320, height: 720 });
  const list = { page: 2, q: '合数', status: 'ACTIVE' };
  await page.goto(
    `/admin/problems/${problemId}?${new URLSearchParams({ panel: 'publish', list: JSON.stringify(list) })}`,
  );
  await page.getByRole('button', { name: '查看判题节点', exact: true }).click();
  await expect(page.getByRole('heading', { name: '判题节点' })).toBeVisible();
  await expect(page.getByText('当前没有在线节点', { exact: true })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'judge-test' });
  await expect(row).toContainText('离线');
  await expect(row).toContainText('cpp');
  await expect(row.locator('time').filter({ visible: true })).toHaveAttribute('datetime', time);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  online = true;
  const refresh = page.getByRole('button', { name: '刷新状态', exact: true });
  await refresh.click();
  await expect(row).toContainText('在线');
  const onlineLanguages = page.getByRole('list', { name: '在线语言', exact: true });
  await expect(onlineLanguages.getByRole('listitem')).toHaveText(['c', 'cpp']);
  await expect(
    page.getByRole('list', { name: '无在线节点的语言' }).getByRole('listitem'),
  ).toHaveText(['pypy']);

  unavailable = true;
  await refresh.click();
  await expect(page.getByText('暂时无法读取判题节点')).toBeVisible();
  await expect(onlineLanguages).toHaveCount(0);
  unavailable = false;
  await refresh.click();
  await expect(onlineLanguages.getByRole('listitem')).toHaveText(['c', 'cpp']);
  await page.getByRole('link', { name: '返回题目检查' }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `/admin/problems/${problemId}` &&
      url.searchParams.get('panel') === 'publish' &&
      url.searchParams.get('list') === JSON.stringify(list),
  );
  await expect(page.getByRole('region', { name: '检查与公开' })).toBeVisible();
});

test('@core edits paired files atomically and preserves the draft when the server has newer test data', async ({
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

  const dialog = page.getByRole('region', { name: '测试数据', exact: true });
  await expect(dialog.getByRole('button', { name: '01.out', exact: true })).toBeVisible();
  await dialog.getByLabel('测试点文件').setInputFiles({
    name: 'public.in',
    mimeType: 'text/plain',
    buffer: Buffer.from('12'),
  });
  await expect(dialog.getByText(/缺少 public\.out/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: '用标程生成答案' })).toHaveCount(0);
  expect(reads).toEqual([]);
  await dialog.getByRole('button', { name: '01.in', exact: true }).click();
  const input = dialog.getByRole('textbox', { name: '01.in', exact: true });
  await expect(input).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: '01.out', exact: true })).toBeVisible();
  expect([...reads].sort()).toEqual(['01.in', '01.out']);
  await expect(dialog.getByText(/UTF-8 BOM · CRLF/)).toBeVisible();
  await input.press('ControlOrMeta+A');
  await page.keyboard.insertText('2 \t\n\n');
  await page.setViewportSize({ width: 860, height: 720 });
  const fileTabs = dialog.getByRole('tablist', { name: '选择文件' });
  const inputTab = fileTabs.getByRole('tab', { name: '01.in', exact: true });
  const outputTab = fileTabs.getByRole('tab', { name: '01.out', exact: true });
  await inputTab.press('ArrowRight');
  await expect(outputTab).toBeFocused();
  await outputTab.press('Enter');
  await expect(dialog.getByRole('textbox', { name: '01.out', exact: true })).toBeVisible();
  await inputTab.click();

  await addFromEditor(page, 'ZIP 导入');
  await expect(dialog.getByRole('button', { name: '选择 ZIP', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: '返回文件编辑' }).click();
  await expect(input).toContainText('2');
  await page.setViewportSize({ width: 1280, height: 720 });

  const actions = dialog.getByRole('button', { name: '测试点操作', exact: true });
  await actions.click();
  await page.getByRole('menuitem', { name: '重命名测试点', exact: true }).click();
  await page.getByLabel('测试点名称').fill('first');
  await page
    .getByRole('dialog', { name: '重命名测试点' })
    .getByRole('button', { name: '确定' })
    .click();
  const list = dialog.getByRole('complementary', { name: '测试点列表' });
  await dialog.getByRole('textbox', { name: 'first.out', exact: true }).click();
  await list.getByRole('button', { name: '02', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: '02.out', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 860, height: 720 });
  await expect(dialog.getByRole('tab', { name: '02.out', selected: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await actions.click();
  await page.getByRole('menuitem', { name: '移除测试点', exact: true }).click();
  await addFromEditor(page, '手写测试点');
  await page.getByLabel('测试点名称').fill('03');
  await page
    .getByRole('dialog', { name: '新增测试点' })
    .getByRole('button', { name: '确定' })
    .click();
  await dialog.getByRole('textbox', { name: '03.in', exact: true }).press('ControlOrMeta+s');
  const confirm = page.getByRole('dialog', { name: '保存公开题目的测试数据' });
  await expect(confirm).toBeVisible();
  expect(writes).toHaveLength(0);
  await expect(confirm).toContainText('保存后共 2 组');
  await confirm.getByRole('button', { name: '保存并沿用限制' }).click();
  await expect(dialog.getByText(/已保存 2 组测试数据/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: '查看运行限制', exact: true })).toBeEnabled();
  expect(writes[0]).toEqual({
    baseDigest: digest,
    testcases: [
      { name: 'first', sourceName: '01', input: '\uFEFF2 \t\r\n\r\n' },
      { name: '03', input: '', output: '' },
    ],
  });

  await page.setViewportSize({ width: 320, height: 720 });
  await expect(dialog.getByRole('button', { name: /测试点$/ })).toBeVisible();
  const newInput = dialog.getByRole('textbox', { name: '03.in', exact: true });
  await newInput.click();
  await page.keyboard.insertText('未保存输入');
  await dialog.getByRole('button', { name: '保存修改' }).click();
  await confirm.getByRole('button', { name: '保存并沿用限制' }).click();
  await expect(dialog.getByText(/服务器上的测试数据已更新/)).toBeVisible();
  await expect(newInput).toContainText('未保存输入');
  await expect(dialog.getByRole('button', { name: '保存修改' })).toBeDisabled();
  await dialog.getByRole('button', { name: '放弃草稿并刷新' }).click();
  const discard = page.getByRole('dialog', { name: '放弃测试数据修改' });
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: '取消', exact: true }).click();
  await expect(newInput).toContainText('未保存输入');
  expect(
    await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: '运行限制', exact: true }).press('Enter');
  const limits = page.getByRole('region', { name: '运行限制', exact: true });
  await expect(limits.getByRole('button', { name: '保存 2 组并继续' })).toBeDisabled();
  await expect(limits.getByText(/服务器上的测试数据已更新/)).toBeVisible();
  await limits.getByRole('button', { name: '返回测试数据' }).click();
  await expect(newInput).toContainText('未保存输入');
  expect(writes).toHaveLength(2);
});

function privateProblem(names: string[], hash: string) {
  const files = names.flatMap((name) =>
    ['in', 'out'].map((extension) => ({
      name: name + '.' + extension,
      sizeBytes: 2,
      sha256: hash,
    })),
  );
  const totalBytes = files.length * 2;
  const testcaseCount = names.length;
  return adminProblem({
    visibility: 'PRIVATE',
    publishedAt: null,
    testData: {
      digest: hash,
      updatedAt: time,
      testcaseCount,
      totalBytes,
      manifest: { testcaseCount, totalBytes, files },
    },
  });
}

test('data verification on public files allows offline edits without losing drafts on a stale save', async ({
  page,
}) => {
  const state = {
    problem: { ...privateProblem(['01'], digest), visibility: 'PUBLIC', publishedAt: time },
    requests: [],
  };
  await mockBackend(page, state);
  const url = '**/api/admin/problems/' + problemId + '/test-data/verification';
  let source = '';
  let version = 0;
  await page.route(url, (route) =>
    success(route, {
      enabled: false,
      programs: version ? [{ source, version, kind: 'ORACLE', updatedAt: time }] : [],
      runs: [],
    }),
  );
  await page.route(url + '/programs/ORACLE', async (route) => {
    const req = route.request();
    expect(req.method()).toBe('PUT');
    expect(req.headers()['x-expected-user-id']).toBe(problemId);
    expect(req.headers()['x-csrf-token']).toBeTruthy();
    const args = req.postDataJSON() as SaveVerificationProgram;
    expect(args.version).toBe(version);
    if (version === 1) {
      version++;
      source = 'int main(){return 42;}';
      return route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        headers: { 'X-Request-Id': requestId },
        json: {
          type: 'about:blank',
          title: '程序已变化',
          status: 409,
          code: 'AUTHORING_INPUT_CHANGED',
          meta: { requestId },
        },
      });
    }
    source = args.source;
    version++;
    return success(route, { source, version, kind: 'ORACLE', updatedAt: time });
  });
  await page.goto('/admin/problems/' + problemId + '?panel=test-data');
  await page.getByRole('button', { name: '验证数据', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '验证数据' });
  await expect(dialog).toContainText('未启用受信沙箱');
  const editor = dialog.locator('.monaco-editor .view-lines');
  await editor.click({ position: { x: 3, y: 4 } });
  await page.keyboard.insertText('int main(){return 0;}');
  await expect(dialog.getByRole('button', { name: '保存并运行' })).toBeDisabled();
  const save = dialog.getByRole('button', { name: '保存程序' });
  await page.keyboard.press('ControlOrMeta+s');
  await expect(dialog).toContainText('C++ · v1');
  await expect(save).toBeDisabled();
  await editor.click({ position: { x: 3, y: 4 } });
  await page.keyboard.insertText('// local');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('本地修改已保留');
  await expect(editor).toContainText('local');
  await expect(save).toBeDisabled();
  await dialog.getByRole('button', { name: '放弃修改，读取新版' }).click();
  await expect(editor).toContainText('42');
  await expect(dialog).toContainText('C++ · v2');
  await expect(dialog.getByRole('button', { name: '运行验证' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(state.requests).toHaveLength(0);
});

test('data verification uses the checked files, preserves drafts and shows the actual receipt at phone width', async ({
  page,
}, testInfo) => {
  const state = { problem: privateProblem(['01', '02'], digest), requests: [] };
  await mockBackend(page, state);
  const url = '**/api/admin/problems/' + problemId + '/test-data/verification';
  const id = 'c18fc556-5208-44f0-b359-1a3cb68eb15a';
  const program = { kind: 'ORACLE', version: 1, source: 'int main() {}', updatedAt: time };
  const run = {
    id,
    kind: 'ORACLE',
    target: 'CURRENT',
    candidateJobId: null,
    version: 1,
    testDataDigest: digest,
    status: 'FAILED',
    counts: { total: 1, executed: 1, passed: 0, unconfirmed: 0, skipped: 0 },
    reason: null,
    stale: false,
    createdAt: time,
  };
  let started = false;
  let key = '';
  let tries = 0;
  await page.route(url, (route) =>
    success(route, { enabled: true, programs: [program], runs: started ? [run] : [] }),
  );
  await page.route(url + '/runs', async (route) => {
    const req = route.request();
    expect(req.headers()['x-expected-user-id']).toBe(problemId);
    expect(req.headers()['x-csrf-token']).toBeTruthy();
    const args = req.postDataJSON() as StartVerificationRun;
    expect(args).toMatchObject({
      names: ['02'],
      version: 1,
      kind: 'ORACLE',
      testDataDigest: digest,
      candidateJobId: null,
    });
    if (!key) {
      key = args.clientRequestId;
      return route.abort();
    }
    expect(args.clientRequestId).toBe(key);
    started = true;
    await success(route, { ...run, status: 'QUEUED', counts: { ...run.counts, executed: 0 } });
  });
  await page.route(url + '/runs/' + id, (route) => {
    const inProgress = tries++ === 0;
    return success(route, {
      run: inProgress ? { ...run, status: 'RUNNING', counts: { ...run.counts, executed: 0 } } : run,
      source: program.source,
      points: inProgress
        ? []
        : [
            {
              name: '02',
              verdict: 'MISMATCH',
              reason: null,
              expected: '1 3 2 4',
              actual: '1 3 4 2',
              truncated: false,
            },
          ],
    });
  });
  await page.goto('/admin/problems/' + problemId + '?panel=test-data');
  await page.getByRole('checkbox', { name: '选择测试点 02' }).press('Space');
  await page.getByRole('button', { name: '验证所选' }).click();
  const dialog = page.getByRole('dialog', { name: '验证数据' });
  await expect(dialog.getByText('已选 1 组')).toBeVisible();
  await expect(dialog.locator('[data-slot="code-editor"]')).toHaveAttribute('data-state', 'ready');
  await testInfo.attach('verification-editor', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await dialog.getByRole('tab', { name: '检查输入' }).click();
  const editor = dialog.locator('.monaco-editor .view-lines');
  await editor.click({ position: { x: 4, y: 4 } });
  await page.keyboard.insertText('int main() {return 1;}');
  await expect(dialog.getByRole('button', { name: '保存并运行' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await page
    .getByRole('dialog', { name: '放弃未保存的验证程序？' })
    .getByRole('button', { name: '取消' })
    .click();
  await dialog.getByRole('tab', { name: '核对答案' }).click();
  await dialog.getByRole('button', { name: '运行验证' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: '运行验证' }).click();
  const report = page.getByRole('dialog', { name: '验证报告' });
  await expect(report.getByText(/可以关闭窗口/)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 590 });
  await expect(report.getByText('答案不符')).toBeVisible();
  await expect(report.getByText('1 3 4 2')).toBeVisible();
  await expect(report.getByText('实际执行 1 组')).toBeVisible();
  await testInfo.attach('verification-report', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  expect(await report.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await report.getByRole('button', { name: '返回验证记录' }).click();
  await expect(
    page.getByRole('dialog', { name: '验证记录' }).getByText('通过 0 组', { exact: false }),
  ).toBeVisible();
  await page.getByRole('button', { name: '返回程序' }).click();
  await dialog.getByRole('tab', { name: /检查输入/ }).click();
  await expect(editor).toContainText('return');
  await dialog.getByRole('button', { name: '关闭验证窗口' }).click();
  await page.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.requests).toHaveLength(0);
});

for (const [source, mode] of [
  ['ANSWERS_ONLY', 'APPEND'],
  ['ANSWERS_ONLY', 'REPLACE'],
  ['ANSWERS_ONLY', 'UPDATE_OUTPUTS'],
  ['GENERATE_CASES', 'APPEND'],
  ['GENERATE_CASES', 'REPLACE'],
] as const) {
  test(`reviewing a candidate with existing files confirms ${mode} for ${source} and uses the resulting collection`, async ({
    page,
  }) => {
    const update = mode === 'UPDATE_OUTPUTS';
    const generated = source === 'GENERATE_CASES';
    const state = {
      problem: privateProblem(update ? ['untouched', 'manual'] : ['manual'], digest),
      requests: [],
    };
    const append = mode === 'APPEND';
    const candidate = 'b'.repeat(64);
    const result = append || update ? 'c'.repeat(64) : candidate;
    const job = {
      id: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65773',
      kind: 'BUILD',
      mode: source,
      status: 'SUCCEEDED',
      stage: 'COMPLETE',
      rowVersion: 4,
      attempt: 1,
      createdAt: time,
      updatedAt: time,
      appliedAt: null as string | null,
    };
    const jobs = '**/api/admin/problems/' + problemId + '/authoring/jobs';
    const path = jobs + '/' + job.id;
    const applications: unknown[] = [];
    await mockBackend(page, state);
    await page.route(jobs, (route) =>
      success(route, { items: [job], capabilities: { build: generated, ai: false } }),
    );
    await page.route(path, (route) =>
      success(route, {
        job,
        ...(job.appliedAt && { appliedTestDataDigest: result }),
        proposal: null,
        errorCode: null,
        reportAvailable: true,
        buildResult: {
          schemaVersion: 1,
          mode: source,
          status: 'SUCCEEDED',
          stage: 'EXPORT',
          testDataDigest: candidate,
          testcaseCount: 1,
          languages: [{ languageId: 'cpp', verdict: 'RAN', status: 'NOT_RUN' }],
        },
      }),
    );
    await page.route(path + '/comparison', (route) =>
      success(route, {
        status: 'DIFFERENT',
        expectedDigest: digest,
        actualDigest: candidate,
        changes: append
          ? [
              {
                name: 'generated',
                expectedOrdinal: null,
                actualOrdinal: 1,
                inputChanged: false,
                outputChanged: false,
              },
              {
                name: 'manual',
                expectedOrdinal: 1,
                actualOrdinal: null,
                inputChanged: false,
                outputChanged: false,
              },
            ]
          : [
              {
                name: 'manual',
                expectedOrdinal: update ? 2 : 1,
                actualOrdinal: 1,
                inputChanged: !update && !generated,
                outputChanged: true,
              },
              ...(update
                ? [
                    {
                      name: 'untouched',
                      expectedOrdinal: 1,
                      actualOrdinal: null,
                      inputChanged: false,
                      outputChanged: false,
                    },
                  ]
                : []),
            ],
      }),
    );
    await page.route(path + '/candidate?**', (route) =>
      success(route, {
        testDataDigest: candidate,
        names: [append ? 'generated' : 'manual'],
        ordinal: 1,
        input: '2 3\n',
        output: '5\n',
      }),
    );
    await page.route(path + '/apply', (route) => {
      applications.push(route.request().postDataJSON());
      job.appliedAt = time;
      state.problem = privateProblem(
        append ? ['manual', 'generated'] : update ? ['untouched', 'manual'] : ['manual'],
        result,
      );
      return success(route, state.problem.testData);
    });
    await page.goto('/admin/problems/' + problemId + '?panel=test-data');
    if (generated) {
      await openDataTool(page, '用标程生成答案');
      const history = page.getByRole('region', { name: '标程生成答案', exact: true });
      await history.getByRole('tab', { name: '任务记录' }).click();
      await expect(history).toContainText('程序生成测试数据');
      await expect(history).toContainText('已运行生成器和标程，未独立验题');
      await history.getByRole('button', { name: '返回测试数据' }).click();
    }
    await page.getByRole('button', { name: '更多操作', exact: true }).click();
    await page.getByRole('menuitem', { name: /^自动出题/ }).click();
    const tool = page.getByRole('dialog', { name: '自动出题' });
    const action = append ? '追加测试点' : update ? '更新输出' : '替换全部数据';
    const preview = tool.getByRole('region', { name: '候选测试数据' });
    await expect(preview.getByLabel((append ? 'generated' : 'manual') + '.out 原文')).toHaveText(
      '5',
    );
    if (generated) {
      await expect(tool).toContainText('程序生成测试数据');
      await expect(tool).toContainText('候选数据已生成 · 尚未应用');
      await expect(tool).toContainText('标程运行完成');
      await expect(tool).not.toContainText(/验题通过|验题完成|候选答案/);
      await expect(tool.getByRole('button', { name: /更新输出/ })).toHaveCount(0);
      if (append) {
        const url = '**/api/admin/problems/' + problemId + '/test-data/verification';
        const program = { kind: 'ORACLE', version: 1, source: 'int main() {}', updatedAt: time };
        const run = {
          id: '9940b011-5985-4250-8139-56aed907ce1a',
          kind: 'ORACLE',
          version: 1,
          target: 'CANDIDATE',
          candidateJobId: job.id,
          testDataDigest: candidate,
          status: 'SUCCEEDED',
          counts: { total: 1, executed: 1, passed: 1, unconfirmed: 0, skipped: 0 },
          stale: false,
          reason: null,
          createdAt: time,
        };
        await page.route(url, (route) =>
          success(route, { enabled: true, programs: [program], runs: [] }),
        );
        await page.route(url + '/runs', (route) => {
          expect(route.request().postDataJSON()).toMatchObject({
            candidateJobId: job.id,
            testDataDigest: candidate,
            names: [],
            version: 1,
          });
          return success(route, run);
        });
        await page.route(url + '/runs/' + run.id, (route) =>
          success(route, {
            run,
            source: program.source,
            points: [
              {
                name: 'generated',
                verdict: 'PASSED',
                reason: null,
                expected: null,
                actual: null,
                truncated: false,
              },
            ],
          }),
        );
        const verify = tool.getByRole('button', { name: '验证候选' });
        await verify.click();
        const dialog = page.getByRole('dialog', { name: '验证数据' });
        await dialog.getByRole('button', { name: '运行验证' }).click();
        const report = page.getByRole('dialog', { name: '验证报告' });
        await expect(report).toContainText('全部通过');
        await expect(report).toContainText('候选数据');
        await page.keyboard.press('Escape');
        await expect(report).toHaveCount(0);
        await expect(verify).toBeFocused();
        expect(applications).toEqual([]);
      }
    }
    if (update) {
      await expect(tool.getByText('manual.out 已变化', { exact: false })).toBeVisible();
      await expect(tool.getByText(/仅原数据包含|顺序 2 → 1/)).toHaveCount(0);
    } else if (!append) {
      await expect(tool.getByRole('button', { name: '更新输出' })).toHaveCount(0);
      await expect(tool.getByText(/候选包含同名测试点/)).toBeVisible();
      await expect(tool.getByRole('button', { name: '追加测试点' })).toBeDisabled();
    }
    const trigger = tool.getByRole('button', { name: action });
    const confirm = page.getByRole('dialog', { name: action });
    for (const close of ['Escape', '取消', '关闭']) {
      await trigger.click();
      // 退出时标题改变会让按名称定位的弹窗提前“消失”，直接观察原节点直到卸载。
      const changes = await confirm.evaluateHandle((dialog) => {
        const original = dialog.textContent;
        const texts: string[] = [];
        const observer = new MutationObserver(() => {
          if (dialog.isConnected && dialog.textContent !== original)
            texts.push(dialog.textContent ?? '');
        });
        observer.observe(dialog, { childList: true, subtree: true, characterData: true });
        return { dialog, texts, observer };
      });
      if (close === 'Escape') await page.keyboard.press('Escape');
      else await confirm.getByRole('button', { name: close, exact: true }).click();
      await page.waitForFunction(({ dialog }) => !dialog.isConnected, changes);
      expect(
        await changes.evaluate(({ texts, observer }) => {
          observer.disconnect();
          return texts;
        }),
      ).toEqual([]);
      await changes.dispose();
      await expect(trigger).toBeFocused();
      expect(applications).toEqual([]);
    }
    await trigger.click();
    if (generated) await expect(confirm).toContainText('候选数据未经独立验题');
    await expect(confirm).toContainText(
      append
        ? '保留现有 1 组，在末尾追加 1 组，共 2 组'
        : update
          ? '仅更新 1 组输出，保留全部 2 组输入'
          : '替换现有 1 组',
    );
    expect(applications).toEqual([]);
    await confirm.getByRole('button', { name: action }).click();
    await expect(tool.getByRole('button', { name: '设置运行限制' })).toBeVisible();
    expect(applications).toEqual([{ rowVersion: 4, testDataDigest: candidate, mode }]);
    if (append || update) {
      await tool.getByRole('button', { name: '返回测试数据' }).click();
      await expect(tool).toBeHidden();
      await page.reload();
      await page.getByRole('button', { name: '更多操作', exact: true }).click();
      await expect(page.getByRole('menuitem', { name: /AI 提案/ })).toBeDisabled();
      await page.getByRole('menuitem', { name: /^自动出题/ }).click();
      await expect(tool.getByRole('button', { name: '设置运行限制' })).toBeVisible();
      await expect(tool.getByRole('button', { name: action })).toHaveCount(0);
    }
    await tool.getByRole('button', { name: '返回测试数据' }).click();
    const files = page.getByRole('region', { name: '测试文件列表' });
    await expect(files.getByRole('button', { name: 'manual.in' })).toBeVisible();
    await expect(files.getByRole('button', { name: 'generated.in' })).toHaveCount(append ? 1 : 0);
  });
}

test('the first save keeps its progress while the new digest arrives before other queries', async ({
  page,
}) => {
  const state = privateEditingSession();
  await mockBackend(page, state);
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/authoring/jobs', async (route) => {
    if (state.problem.testData) await pending;
    await route.fallback();
  });
  await page.route('**/api/admin/problems/*/test-data', async (route) => {
    const request = route.request().postDataJSON() as EditTestDataRequest;
    expect(request.baseDigest).toBeNull();
    state.problem = privateProblem(
      request.testcases.map(({ name }) => name),
      digest,
    );
    await success(route, state.problem.testData);
  });
  await page.goto('/admin/problems/' + problemId + '?panel=test-data');
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  await data.getByRole('button', { name: '手写测试点' }).click();
  await page
    .getByRole('dialog', { name: '新增测试点' })
    .getByRole('button', { name: '确定' })
    .click();
  for (const name of ['01', '02', '03']) {
    if (name !== '01') await data.getByRole('button', { name: '新增下一组 ' + name }).click();
    await data.getByRole('textbox', { name: name + '.in', exact: true }).fill('1 2');
    await data.getByRole('textbox', { name: name + '.out', exact: true }).fill('3');
  }
  await data.getByRole('button', { name: '返回文件列表' }).click();
  const save = data.getByRole('button', { name: '保存修改' });
  // 首次保存后只有新指纹进入工作台，才会读取该题的限制。
  const limits = page.waitForRequest('**/api/admin/problems/*/limits');
  await save.click();
  await limits;
  try {
    await expect(save).toBeDisabled();
    await expect(data.getByText('正在保存测试数据…')).toBeVisible();
    await expect(data.getByText(/服务器上的测试数据已更新|放弃草稿并刷新/)).toHaveCount(0);
  } finally {
    release();
  }
  await expect(data.getByText(/已保存 3 组测试数据/)).toBeVisible();
  await expect(save).toHaveCount(0);
});

test('publication distinguishes saved data from pending edits and returns to the draft', async ({
  page,
}) => {
  const state = { problem: privateProblem(['saved'], digest), requests: [] };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  await page.getByRole('button', { name: '手写测试点', exact: true }).click();
  await page.getByLabel('测试点名称').fill('draft');
  await page
    .getByRole('dialog', { name: '新增测试点' })
    .getByRole('button', { name: '确定' })
    .click();
  const draft = page.getByRole('textbox', { name: 'draft.in', exact: true });
  await draft.fill('42');
  const publishStep = page.getByRole('button', { name: /^(返回)?公开检查$/ });
  await publishStep.press('Enter');
  const review = page.getByRole('region', { name: '检查与公开' });
  const back = review.getByRole('button', { name: '返回测试数据' });
  const publish = review.getByRole('button', { name: '公开题目', exact: true });
  await expect(back).toBeFocused();
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect(review.getByText('新增 1 组 · 保存后共 2 组')).toBeVisible();
  await expect(review.getByText('已保存 1 组测试数据')).toBeVisible();
  await expect(publish).toBeDisabled();
  const heading = review.getByRole('heading', { name: '按已保存的测试数据检查' });
  expect(await back.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
    await heading.evaluate((el) => el.getBoundingClientRect().top),
  );
  await back.press('Enter');
  await expect(draft).toHaveText('42');
  await page.getByRole('button', { name: '放弃修改', exact: true }).press('Enter');
  await page
    .getByRole('dialog', { name: '放弃测试数据修改' })
    .getByRole('button', { name: '放弃修改' })
    .click();
  await publishStep.press('Enter');
  await expect(back).toBeHidden();
  await expect(publish).toBeEnabled();
  expect(state.requests).toHaveLength(0);
});

test('a filtered filename keeps its pair and returns to the edited file across widths', async ({
  page,
}) => {
  const names = Array.from({ length: 36 }, (_, i) => String(i + 1).padStart(2, '0'));
  await mockBackend(page, { problem: privateProblem(names, digest), requests: [] });
  await page.route(`**/api/admin/problems/${problemId}/test-data/files/*?digest=*`, (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'X-Request-Id': requestId, 'Content-Length': '2' },
      body: Buffer.from('42'),
    }),
  );
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  const pair = (name: string) => data.getByRole('button', { name, exact: true });
  const search = data.getByRole('searchbox', { name: '筛选测试点' });
  await search.fill('34.OUT');
  await expect(pair('34.in')).toBeVisible();
  await expect(pair('02.in')).toHaveCount(0);
  await search.clear();
  await pair('34.out').click();
  const editor = data.getByRole('textbox', { name: '34.out' });
  await editor.fill('99');
  for (const [width, height] of [
    [375, 480],
    [844, 390],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText('99');
    await expect.poll(() => editor.evaluate((el) => el.clientHeight)).toBeGreaterThanOrEqual(140);
    await expect(pair('保存修改')).toBeInViewport({ ratio: 1 });
    await expect(pair('返回文件列表')).toBeInViewport({ ratio: 1 });
  }
  await pair('返回文件列表').click();
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(pair('34.out')).toBeFocused();
  await page.setViewportSize({ width: 320, height: 580 });
  await expect(pair('34.out')).toBeInViewport({ ratio: 0.95 });
  await expect(pair('34.out')).toHaveAccessibleDescription('已修改');
  await expect(pair('34.in')).not.toHaveAccessibleDescription('已修改');
  await pair('仅看新增和修改').click();
  await expect(pair('02.in')).toHaveCount(0);
  await expect(pair('34.in')).toBeVisible();
  await expect(data.getByText(/修改 1 组 · 保存后共 36 组/)).toBeVisible();
  await search.fill('02');
  await expect(data.getByText('未找到匹配的测试点')).toBeVisible();
  await pair('清除筛选').click();
  await expect(pair('02.in')).toBeVisible();
  await expect(search).toHaveValue('');
  await expect(pair('保存修改')).toBeEnabled();
});

test('the file list keeps filtered selection explicit and reorders pairs only in judge order', async ({
  page,
}) => {
  const names = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
  const state = { problem: privateProblem(names, digest), requests: [] };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const files = page.getByRole('region', { name: '测试文件列表' });
  const search = page.getByRole('searchbox', { name: '筛选测试点' });
  await files.getByRole('checkbox', { name: '选择测试点 01' }).press('Space');
  await search.fill('12.in');
  await files.getByRole('checkbox', { name: '选择全部可见测试点' }).press('Space');
  await expect(
    files.getByRole('status').filter({ hasText: '已选 2 组' }).getByText('筛选外 1 组'),
  ).toBeVisible();
  await expect(files.getByRole('button', { name: '移除所选' })).toBeInViewport({ ratio: 1 });
  await files.getByRole('button', { name: '取消勾选' }).click();
  await files.getByRole('button', { name: '测试点操作 12' }).click();
  await expect(page.getByRole('menuitem', { name: '重命名测试点' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '上移测试点' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: /^(移到最前|移到最后|移动到…)$/ })).toHaveCount(
    0,
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await search.clear();
  const move = async (direction: string) => {
    await files.getByRole('button', { name: '测试点操作 02' }).click();
    await page.getByRole('menuitem', { name: direction + '测试点' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
  };
  await move('上移');
  const firstRow = files.getByRole('listitem').first();
  await expect(firstRow.getByRole('button', { name: '02.in' })).toBeVisible();
  await expect(firstRow.getByRole('button', { name: '02.out' })).toBeVisible();
  await expect(page.getByText('判题顺序已调整')).toBeVisible();
  await move('下移');
  await expect(firstRow.getByRole('button', { name: '01.in' })).toBeVisible();
  await expect(page.getByRole('button', { name: '保存修改' })).toHaveCount(0);
  expect(state.requests).toHaveLength(0);
});

test('a handwritten 01 moves ahead of 02 through 07 in one action and only saves on request', async ({
  page,
}) => {
  const existing = ['02', '03', '04', '05', '06', '07'];
  const state = { problem: privateProblem(existing, digest), requests: [] };
  const writes: EditTestDataRequest[] = [];
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/test-data`, (route) => {
    expect(route.request().method()).toBe('PATCH');
    const request = route.request().postDataJSON() as EditTestDataRequest;
    writes.push(request);
    state.problem = privateProblem(
      request.testcases.map(({ name }) => name),
      'b'.repeat(64),
    );
    return success(route, state.problem.testData);
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  const files = data.getByRole('region', { name: '测试文件列表' });
  const rows = files.getByRole('listitem');
  await data.getByRole('button', { name: '手写测试点' }).click();
  const dialog = page.getByRole('dialog', { name: '新增测试点' });
  await dialog.getByLabel('测试点名称').fill('01');
  await dialog.getByRole('button', { name: '确定' }).click();
  await data.getByRole('textbox', { name: '01.in', exact: true }).fill('1 2');
  await data.getByRole('textbox', { name: '01.out', exact: true }).fill('3');
  await data.getByRole('button', { name: '返回文件列表' }).click();
  await rows.last().getByRole('button', { name: '测试点操作 01' }).click();
  await page.getByRole('menuitem', { name: '移到最前', exact: true }).click();
  await expect(rows.first().getByRole('button', { name: '01.in' })).toBeVisible();
  await expect(rows.first().getByRole('button', { name: '01.out' })).toBeVisible();
  expect(writes).toHaveLength(0);
  await data.getByRole('button', { name: '保存修改' }).click();
  await expect(data.getByText(/已保存 7 组测试数据/)).toBeVisible();
  expect(writes).toEqual([
    {
      baseDigest: digest,
      testcases: [
        { name: '01', input: '1 2', output: '3' },
        ...existing.map((name) => ({ name, sourceName: name })),
      ],
    },
  ]);
  expect(state.requests).toHaveLength(0);
});

test('absolute testcase moves reject invalid positions and follow the pair across pages', async ({
  page,
}) => {
  const names = Array.from({ length: 130 }, (_, i) => String(i + 1).padStart(3, '0'));
  const state = { problem: privateProblem(names, digest), requests: [] };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const files = page.getByRole('region', { name: '测试文件列表' });
  const actions = files.getByRole('button', { name: '测试点操作 001', exact: true });
  const inputFile = files.getByRole('button', { name: '001.in', exact: true });
  const save = page.getByRole('button', { name: '保存修改' });
  const move = async (name: string) => {
    await actions.click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  const dialog = page.getByRole('dialog', { name: '移动测试点' });
  const target = dialog.getByRole('textbox', { name: '目标序号' });
  const confirm = dialog.getByRole('button', { name: '移动', exact: true });
  await move('移动到…');
  await expect(target).toBeFocused();
  await expect(target).toHaveValue('1');
  await expect(confirm).toBeDisabled();
  for (const value of ['0', '131', '1.5']) {
    await target.fill(value);
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByText('请输入 1 到 130 之间的整数。')).toBeVisible();
  }
  await target.fill('83');
  await expect(confirm).toBeEnabled();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(
    files.getByRole('listitem').first().getByRole('button', { name: '001.in' }),
  ).toBeVisible();
  await expect(save).toHaveCount(0);

  await move('移动到…');
  await expect(target).toBeFocused();
  await page.keyboard.type('83');
  await expect(target).toHaveValue('83');
  await target.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(files.getByText('第 2 / 3 页')).toBeVisible();
  // 每页 64 组，全局第 83 组应处于第 2 页第 19 行。
  const destination = files.getByRole('listitem').nth(18);
  await expect(destination.getByRole('button', { name: '001.out' })).toBeVisible();
  await expect(inputFile).toBeFocused();
  await expect(inputFile).toBeInViewport({ ratio: 1 });
  await expect(save).toBeEnabled();
  await move('移到最后');
  await expect(files.getByText('第 3 / 3 页')).toBeVisible();
  await expect(
    files.getByRole('listitem').nth(1).getByRole('button', { name: '001.out' }),
  ).toBeVisible();
  await expect(inputFile).toBeFocused();
  await move('移到最前');
  await expect(files.getByText('第 1 / 3 页')).toBeVisible();
  await expect(inputFile).toBeFocused();
  await expect(inputFile).toBeInViewport({ ratio: 1 });
  await expect(save).toHaveCount(0);
  expect(state.requests).toHaveLength(0);
});

test('cross-page moves keep checked pairs in judge order and undo just the move', async ({
  page,
}) => {
  const names = Array.from({ length: 70 }, (_, i) => String(i + 1).padStart(2, '0'));
  const state = { problem: privateProblem(names, digest), requests: [] };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const files = page.getByRole('region', { name: '测试文件列表' });
  const box = (name: string) => files.getByRole('checkbox', { name: '选择测试点 ' + name });
  const button = (name: string) => files.getByRole('button', { name, exact: true });
  await button('下一页').click();
  await box('68').press('Space');
  await button('上一页').click();
  await box('03').press('Space');
  const filter = page.getByRole('searchbox', { name: '筛选测试点' });
  await filter.fill('03');
  await expect(button('移动到…')).toHaveCount(0);
  await filter.clear();
  await expect(button('移动到…')).toBeInViewport({ ratio: 1 });
  await expect(button('更新答案')).toBeInViewport({ ratio: 1 });
  await button('移动到…').click();
  const dialog = page.getByRole('dialog', { name: '移动测试点' });
  const target = dialog.getByRole('textbox', { name: '起始序号' });
  await expect(target).toBeFocused();
  await target.fill('70');
  await expect(dialog.getByRole('button', { name: '移动', exact: true })).toBeDisabled();
  await target.fill('69');
  await target.press('Enter');
  await expect(button('03.in')).toBeFocused();
  await expect(button('03.in')).toBeInViewport({ ratio: 1 });
  await expect(button('68.out')).toBeInViewport({ ratio: 1 });
  await expect(button('上一页')).toBeInViewport({ ratio: 1 });
  await expect(box('03')).toBeChecked();
  await expect(box('68')).toBeChecked();
  await expect(
    files.getByRole('listitem').nth(4).getByRole('button', { name: '03.out' }),
  ).toBeVisible();
  await expect(
    files.getByRole('listitem').nth(5).getByRole('button', { name: '68.out' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '保存修改' })).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: '撤销移动' }).click();
  await expect(button('03.in')).toBeFocused();
  await expect(
    files.getByRole('listitem').nth(2).getByRole('button', { name: '03.out' }),
  ).toBeVisible();
  await expect(box('03')).toBeChecked();
  await expect(page.getByRole('button', { name: '保存修改' })).toHaveCount(0);
  await button('下一页').click();
  await expect(box('68')).toBeChecked();
  expect(state.requests).toHaveLength(0);
});

test('moving a case in the editor preserves the edited side, content and return position', async ({
  page,
}) => {
  const names = Array.from({ length: 70 }, (_, i) => String(i + 1).padStart(2, '0'));
  const state = { problem: privateProblem(names, digest), requests: [] };
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/test-data/files/*?digest=*`, (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'X-Request-Id': requestId, 'Content-Length': '2' },
      body: Buffer.from('42'),
    }),
  );
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  const output = data.getByRole('button', { name: '04.out', exact: true });
  await output.click();
  const editor = data.getByRole('textbox', { name: '04.out', exact: true });
  await editor.fill('37');
  await data.getByRole('button', { name: '返回文件列表' }).click();
  await data.getByRole('button', { name: '仅看新增和修改' }).click();
  await expect(data.getByRole('button', { name: '03.out', exact: true })).toHaveCount(0);
  await output.click();
  const actions = data.getByRole('button', { name: '测试点操作', exact: true });
  await actions.click();
  await expect(page.getByRole('menuitem', { name: '移到最后' })).toBeVisible();
  await page.getByRole('menuitem', { name: '移到最后' }).click();
  const list = data.getByRole('complementary', { name: '测试点列表' });
  await expect(
    list.getByRole('listitem').last().getByRole('button', { pressed: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(editor).toHaveText('37');
  await page.setViewportSize({ width: 375, height: 660 });
  await actions.click();
  await page.getByRole('menuitem', { name: '移动到…' }).click();
  const target = page.getByRole('textbox', { name: '目标序号' });
  await expect(target).toHaveValue('70');
  await target.fill('67');
  await target.press('ControlOrMeta+s');
  await expect(target).toBeFocused();
  await target.press('Enter');
  await expect(data.getByRole('tab', { name: '04.out', selected: true })).toBeVisible();
  await expect(editor).toHaveText('37');
  await data.getByRole('button', { name: '返回文件列表' }).click();
  await expect(output).toBeFocused();
  await expect(output).toHaveAccessibleDescription('已修改');
  await expect(
    data.getByRole('listitem').nth(2).getByRole('button', { name: '04.in' }),
  ).toBeVisible();
  await data.getByRole('button', { name: '撤销移动' }).click();
  await expect(
    data
      .getByRole('list', { name: '判题顺序' })
      .getByRole('listitem')
      .last()
      .getByRole('button', { name: '04.out' }),
  ).toHaveAccessibleDescription('已修改');
  await expect(data.getByRole('button', { name: '保存修改' })).toBeEnabled();
  expect(state.requests).toHaveLength(0);
});

test('paired editors keep each file separate when an old output arrives after switching', async ({
  page,
}) => {
  await mockBackend(page, { problem: privateProblem(['01', '02'], digest), requests: [] });
  let finish = () => {};
  const delayed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route(
    `**/api/admin/problems/${problemId}/test-data/files/*?digest=*`,
    async (route) => {
      const name = new URL(route.request().url()).pathname.split('/').at(-1) ?? '';
      if (name === '01.out') await delayed;
      await route.fulfill({
        contentType: 'application/octet-stream',
        headers: { 'X-Request-Id': requestId, 'Content-Length': '2' },
        body: Buffer.from(name.slice(1, 2) + (name.endsWith('.in') ? 'I' : 'O')),
      });
    },
  );
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  const box = (name: string) => data.getByRole('textbox', { name, exact: true });
  const response = page.waitForResponse((res) => res.url().includes('/files/01.out?'));
  await data.getByRole('button', { name: '01.in', exact: true }).click();
  await expect(box('01.in')).toHaveText('1I');
  await expect(box('01.in')).toBeFocused();
  await box('01.in').fill('first');
  const list = data.getByRole('complementary', { name: '测试点列表' });
  await list.getByRole('button', { name: '02', exact: true }).click();
  await expect(box('02.out')).toHaveText('2O');
  await box('02.out').fill('second');
  finish();
  await response;
  await expect(box('02.in')).toHaveText('2I');
  await expect(box('02.out')).toHaveText('second');
  await list.getByRole('button', { name: '01，已修改' }).click();
  await expect(box('01.in')).toHaveText('first');
  await expect(box('01.out')).toHaveText('1O');
});

test('selected inputs update matching answers separately from new files and other drafts', async ({
  page,
}) => {
  const state = { problem: privateProblem(['01', '02', '03'], digest), requests: [] };
  const reads: string[] = [];
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/authoring/jobs`, (route) => {
    expect(route.request().method()).toBe('GET');
    return success(route, { items: [] });
  });
  await page.route(`**/api/admin/problems/${problemId}/test-data/files/*?digest=*`, (route) => {
    const url = new URL(route.request().url());
    const file = url.pathname.split('/').at(-1) ?? '';
    expect(url.searchParams.get('digest')).toBe(digest);
    reads.push(file);
    return route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'X-Request-Id': requestId, 'Content-Length': '2' },
      body: Buffer.from(file.slice(0, 2)),
    });
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  const row = (name: string) => data.getByRole('checkbox', { name: '选择测试点 ' + name });
  const firstRow = data.getByRole('button', { name: '01.in', exact: true });
  await expect(firstRow).toBeVisible();
  await data.getByLabel('测试点文件').setInputFiles({
    name: 'new.in',
    mimeType: 'text/plain',
    buffer: Buffer.from('draft'),
  });
  await data.getByRole('button', { name: '用标程生成答案' }).click();
  await expect(page.getByLabel('文件主名')).toHaveValue('new');
  await page.getByRole('button', { name: '返回测试数据' }).click();
  await data.getByLabel('测试点文件').setInputFiles({
    name: 'pending.in',
    mimeType: 'text/plain',
    buffer: Buffer.from('pending'),
  });
  await expect(data.getByText('pending.in')).toBeVisible();
  const top = () => firstRow.evaluate((node) => node.getBoundingClientRect().top);
  const initialTop = await top();
  await row('03').press('Space');
  expect(await top()).toBe(initialTop);
  await row('01').press('Space');
  await expect(data.getByText('已选 2 组')).toBeVisible();
  await data.getByRole('button', { name: '移除所选' }).click();
  await expect(data.getByText(/删除 2 组/)).toBeVisible();
  await expect(row('01')).toHaveCount(0);
  await data.getByRole('button', { name: '撤销移除' }).click();
  await expect(row('01')).not.toBeChecked();
  await row('03').press('Space');
  await row('01').press('Space');
  const update = data.getByRole('button', { name: '更新答案' });
  await update.click();
  await expect(page.getByRole('tab', { name: '更新答案' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByLabel('文件主名')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '手填输入' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '生成答案', exact: true })).toBeVisible();
  await expect(page.getByLabel('输入内容')).toHaveValue('01');
  await expect(page.getByLabel('输入内容')).not.toBeEditable();
  const choose = page.getByRole('button', { name: /测试输入 · 2 组/ });
  await expect(choose).toContainText('01.in');
  await choose.click();
  await page.getByRole('option', { name: /03.in/ }).click();
  await expect(page.getByLabel('输入内容')).toHaveValue('03');
  await page.getByRole('button', { name: '返回测试数据' }).click();
  await expect(update).toBeFocused();
  await expect(row('01')).toBeChecked();
  await expect(data.getByText('pending.in')).toBeVisible();
  await data.getByRole('button', { name: '继续编辑标程' }).click();
  await expect(page.getByLabel('文件主名')).toHaveValue('new');
  await expect(page.getByLabel('输入内容')).toHaveValue('draft');
  expect(reads.sort()).toEqual(['01.in', '03.in']);
  expect(state.requests).toHaveLength(0);
});

test('an unconfigured build service disables answer actions but leaves pairs and manual entry available', async ({
  page,
}) => {
  const state = { problem: privateProblem(['01'], digest), requests: [] };
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/authoring/jobs`, (route) =>
    success(route, { items: [], capabilities: { build: false, ai: false } }),
  );
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  await data.getByRole('checkbox', { name: '选择测试点 01' }).press('Space');
  await expect(data.getByRole('button', { name: '更新答案' })).toBeDisabled();
  await expect(data.getByText('执行服务未配置，暂不能生成数据。')).toBeVisible();
  await data.getByRole('button', { name: '取消勾选' }).click();
  await data.getByRole('button', { name: '程序工具' }).click();
  await expect(page.getByRole('menuitem', { name: '用标程生成答案' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: '高级生成与验题' })).toBeDisabled();
  await page.getByRole('menuitem', { name: '任务记录' }).press('Enter');
  const tool = page.getByRole('dialog', { name: '自动出题' });
  await expect(tool.getByRole('tab', { name: '任务记录', selected: true })).toBeVisible();
  await tool.getByRole('button', { name: '返回测试数据' }).click();
  for (const name of ['手写测试点', '上传文件对', 'ZIP 导入'])
    await expect(data.getByRole('button', { name })).toBeEnabled();
  const input = { name: '02.in', mimeType: 'text/plain', buffer: Buffer.from('2') };
  await data.getByLabel('测试点文件').setInputFiles(input);
  await expect(data.getByRole('alert')).toHaveText(
    '当前无法生成答案，请同时选择同名的 .in 和 .out 文件。',
  );
  await data.getByLabel('测试点文件').setInputFiles([input, { ...input, name: '02.out' }]);
  await expect(data.getByRole('button', { name: '02.out' })).toBeVisible();
  await expect(data.getByRole('button', { name: '保存修改' })).toBeEnabled();
  expect(state.requests).toHaveLength(0);
});

test('@core dropping a ZIP from the file list requires confirmation and preserves pending input on cancel', async ({
  page,
}) => {
  const state = { problem: privateProblem(['01'], digest), requests: [] };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  await data
    .getByLabel('测试点文件')
    .setInputFiles({ name: 'pending.in', mimeType: 'text/plain', buffer: Buffer.from('1') });
  await expect(data.getByText('pending.in')).toBeVisible();
  const transfer = await page.evaluateHandle(() => {
    const files = new DataTransfer();
    files.items.add(new File(['zip'], 'data.zip'));
    return files;
  });
  await data
    .getByRole('region', { name: '测试文件列表' })
    .dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  const confirm = page.getByRole('dialog', { name: '替换测试数据' });
  await expect(confirm).toContainText('整份替换现有 1 组数据');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(data.getByText('pending.in')).toBeVisible();
  await backToProblems(page).click();
  await expect(page.getByRole('dialog', { name: '离开前确认未提交内容' })).toContainText(
    '暂存的输入文件',
  );
  expect(state.requests).toHaveLength(0);
});

test('continuous handwriting skips existing names, follows the input and saves at publication', async ({
  page,
}) => {
  const state = { problem: privateProblem(['03'], digest), requests: [] };
  const writes: EditTestDataRequest[] = [];
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/test-data`, (route) => {
    expect(route.request().method()).toBe('PATCH');
    writes.push(route.request().postDataJSON() as EditTestDataRequest);
    state.problem = privateProblem(['03', '02', 'edge', '04'], 'b'.repeat(64));
    return success(route, state.problem.testData);
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  const file = (name: string) => data.getByRole('textbox', { name, exact: true });
  const button = (name: string) => data.getByRole('button', { name, exact: true });
  const name = page.getByLabel('测试点名称');
  await button('手写测试点').press('Enter');
  await expect(name).toHaveValue('02');
  await name.press('Enter');
  await expect(file('02.in')).toBeFocused();
  await file('02.in').fill('17');
  await file('02.out').fill('34');
  await file('02.out').press('ControlOrMeta+Shift+Enter');
  await expect(file('04.in')).toBeFocused();
  await expect(name).toHaveCount(0);
  await file('04.in').fill('21');
  await button('重命名测试点 04').click();
  await name.fill('02');
  await name.press('Enter');
  await expect(page.getByText('此名称已存在。')).toBeVisible();
  await name.fill('edge');
  await name.press('Enter');
  await expect(file('edge.in')).toHaveText('21');
  await page.setViewportSize({ width: 320, height: 560 });
  await data.getByRole('tab', { name: 'edge.out' }).click();
  await file('edge.out').fill('42');
  await expect(button('新增下一组 04')).toBeInViewport({ ratio: 1 });
  await button('新增下一组 04').click();
  await expect(file('04.in')).toBeFocused();
  await file('04.in').fill('10');
  await button('返回文件列表').press('Enter');
  await expect(button('04.in')).toBeFocused();
  await button('04.in').press('ArrowUp');
  await expect(button('edge.in')).toBeFocused();
  await button('edge.in').press('F2');
  await expect(name).toHaveValue('edge');
  await name.press('Escape');
  await expect(button('edge.in')).toBeFocused();
  await expect(button('04.out')).toHaveAccessibleDescription(/未填输出/);
  await page.getByRole('button', { name: '公开检查', exact: true }).press('Enter');
  const review = page.getByRole('region', { name: '检查与公开' });
  await expect(review.getByText(/1 组未填输出/)).toBeVisible();
  const save = review.getByRole('button', { name: '保存 4 组并继续' });
  await expect(save).toBeEnabled();
  expect(writes).toHaveLength(0);
  await save.press('Enter');
  await expect(save).toBeHidden();
  await expect(review.getByText(/4 组测试数据/)).toBeVisible();
  expect(writes).toEqual([
    {
      baseDigest: digest,
      testcases: [
        { name: '03', sourceName: '03' },
        { name: '02', input: '17', output: '34' },
        { name: 'edge', input: '21', output: '42' },
        { name: '04', input: '10', output: '' },
      ],
    },
  ]);
});

test('the first test data save unlocks the limits preview only after the server read', async ({
  page,
}, testInfo) => {
  const state = {
    problem: adminProblem({
      title: 'A + B',
      visibility: 'PRIVATE',
      publishedAt: null,
      testData: null,
    }),
    requests: [],
  };
  await mockBackend(page, state);
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requests: string[] = [];
  await page.route(`**/api/admin/problems/${problemId}/test-data`, (route) => {
    requests.push(route.request().method());
    state.problem.testData = privateProblem(['01'], digest).testData;
    return success(route, state.problem.testData);
  });
  await page.route(`**/api/admin/problems/${problemId}/limits`, async (route) => {
    requests.push(route.request().method());
    await pending;
    return success(route, {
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
    });
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  await page.getByRole('button', { name: '手写测试点' }).click();
  await page.getByLabel('测试点名称').press('Enter');
  await page.getByRole('textbox', { name: '01.in' }).fill('1 2');
  await page.getByRole('textbox', { name: '01.out' }).fill('3');
  await page.getByRole('button', { name: '运行限制', exact: true }).press('Enter');
  const limits = page.getByRole('region', { name: '运行限制', exact: true });
  const language = limits.getByRole('button', { name: /基准语言$/ });
  const cpu = limits.getByLabel('CPU 时间');
  const saveData = limits.getByRole('button', { name: '保存 1 组并继续' });
  await expect(saveData).toBeEnabled();
  await expect(limits.getByText('初始建议 · 尚未生效')).toBeVisible();
  await expect(language).toBeDisabled();
  await expect(cpu).toBeDisabled();
  await expect(cpu).toHaveValue('1000');
  await expect(limits.getByLabel('内存')).toHaveValue('256');
  await expect(limits.getByLabel('墙钟时间')).toBeDisabled();
  await expect(limits.getByRole('button', { name: '用标程标定' })).toHaveCount(0);
  await expect(limits.getByRole('button', { name: '保存限制' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('limits-preview.png') });
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(saveData).toBeInViewport({ ratio: 1 });
  const back = limits.getByRole('button', { name: '返回测试数据' });
  expect((await back.boundingBox())?.y).toEqual((await saveData.boundingBox())?.y);
  expect(await limits.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('limits-preview-mobile.png') });
  expect(requests).toEqual([]);
  await saveData.press('Enter');
  await expect.poll(() => requests).toEqual(['PATCH', 'GET']);
  await expect(cpu).toBeDisabled();
  await expect(language).toBeDisabled();
  release();
  await expect(language).toBeFocused();
  await expect(cpu).toBeEditable();
  await expect(limits.getByRole('button', { name: '保存限制' })).toBeEnabled();
  expect(requests).toEqual(['PATCH', 'GET']);
});

test('public data saved from limits needs confirmation on every attempt and survives a failure', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ testData: privateProblem(['01'], digest).testData }),
    requests: [],
  };
  const writes: EditTestDataRequest[] = [];
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/test-data`, (route) => {
    expect(route.request().method()).toBe('PATCH');
    writes.push(route.request().postDataJSON() as EditTestDataRequest);
    if (writes.length === 1) {
      return route.fulfill({
        status: 503,
        contentType: 'application/problem+json',
        headers: { 'X-Request-Id': requestId },
        body: JSON.stringify({
          type: 'about:blank',
          title: '测试数据暂时无法保存',
          status: 503,
          code: 'SERVICE_UNAVAILABLE',
          meta: { requestId },
        }),
      });
    }
    state.problem = adminProblem({
      testData: privateProblem(['01', '02'], 'b'.repeat(64)).testData,
    });
    return success(route, state.problem.testData);
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  await page.getByRole('button', { name: '手写测试点' }).click();
  await page.getByLabel('测试点名称').press('Enter');
  await page.getByRole('textbox', { name: '02.in' }).fill('23');
  await page.getByRole('textbox', { name: '02.out' }).fill('46');
  await page.getByRole('button', { name: '运行限制', exact: true }).press('Enter');
  const limits = page.getByRole('region', { name: '运行限制', exact: true });
  const save = limits.getByRole('button', { name: '保存 2 组并继续' });
  const confirm = page.getByRole('dialog', { name: '保存公开题目的测试数据' });
  await save.press('Enter');
  await expect(confirm).toContainText('作为手动限制与新数据同时生效');
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(save).toBeFocused();
  expect(writes).toHaveLength(0);
  await save.click();
  await confirm.getByRole('button', { name: '保存并沿用限制' }).click();
  await expect(limits.getByText(/测试数据暂时无法保存/)).toBeVisible();
  await expect(save).toBeEnabled();
  await save.click();
  await confirm.getByRole('button', { name: '保存并沿用限制' }).click();
  await expect(save).toBeHidden();
  await expect(limits.getByRole('textbox', { name: 'CPU 时间' })).toBeEnabled();
  await expect(limits.getByText(/测试数据暂时无法保存/)).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual({
    baseDigest: digest,
    testcases: [
      { name: '01', sourceName: '01' },
      { name: '02', input: '23', output: '46' },
    ],
  });
  expect(writes[1]).toEqual(writes[0]);
});

test('@core handwritten and uploaded pairs stay together until the author saves the complete collection', async ({
  page,
}) => {
  const state = { problem: privateProblem(['saved'], digest), requests: [] };
  const writes: EditTestDataRequest[] = [];
  let finishSave = () => {};
  const pending = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/test-data`, async (route) => {
    expect(route.request().method()).toBe('PATCH');
    expect(route.request().headers()['x-test-data-base']).toBeUndefined();
    expect(route.request().headers()['x-reuse-limits']).toBeUndefined();
    writes.push(route.request().postDataJSON() as EditTestDataRequest);
    await pending;
    state.problem = privateProblem(['saved', 'manual', 'uploaded'], 'b'.repeat(64));
    return success(route, state.problem.testData);
  });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  await expect(data.getByRole('button', { name: 'saved.in' })).toBeVisible();
  await data.getByRole('button', { name: '手写测试点' }).click();
  const dialog = page.getByRole('dialog', { name: '新增测试点' });
  await expect(dialog.getByLabel('测试点名称')).toHaveValue('02');
  await dialog.getByLabel('测试点名称').fill('manual');
  await dialog.getByRole('button', { name: '确定' }).click();
  await data.getByRole('textbox', { name: 'manual.in' }).fill('21');
  await expect(data.getByRole('textbox', { name: 'manual.out' })).toBeVisible();
  await data.getByRole('textbox', { name: 'manual.out' }).fill('42');
  await data.getByRole('button', { name: '返回文件列表' }).click();
  await expect(data.getByRole('button', { name: 'manual.out', exact: true })).toBeFocused();

  const chooser = page.waitForEvent('filechooser');
  await data.getByRole('button', { name: '上传文件对' }).click();
  await (
    await chooser
  ).setFiles([
    { name: 'uploaded.out', mimeType: 'text/plain', buffer: Buffer.from('4\n') },
    { name: 'uploaded.in', mimeType: 'text/plain', buffer: Buffer.from('2\n') },
  ]);
  await expect(data.getByRole('button', { name: 'uploaded.out' })).toBeVisible();
  await expect(data.getByText(/新增 2 组 · 保存后共 3 组/)).toBeVisible();
  await data.getByLabel('测试点文件').setInputFiles({
    name: 'pending.in',
    mimeType: 'text/plain',
    buffer: Buffer.from('12'),
  });
  const generate = data.getByRole('button', { name: '用标程生成答案' });
  await expect(generate).toBeDisabled();
  const steps = page.getByRole('toolbar', { name: '出题步骤' });
  await expect(steps.getByText('未保存', { exact: true })).toBeVisible();
  await steps.getByRole('button', { name: '运行限制' }).click();
  const calibration = page.getByRole('region', { name: '运行限制', exact: true });
  await expect(calibration.getByText(/测试数据尚未保存/)).toBeVisible();
  await expect(calibration.getByRole('textbox', { name: 'CPU 时间' })).toBeDisabled();
  await expect(calibration.getByRole('button', { name: '保存限制' })).toHaveCount(0);
  await expect(calibration.getByRole('button', { name: '保存 3 组并继续' })).toBeEnabled();
  await calibration.getByRole('button', { name: '用标程标定' }).click();
  await expect(calibration.getByRole('button', { name: '运行参考程序标定' })).toBeDisabled();
  expect(writes).toHaveLength(0);
  await steps.getByRole('button', { name: '测试数据' }).click();
  await expect(data.getByRole('button', { name: 'manual.in' })).toBeVisible();
  await expect(data.getByRole('button', { name: 'uploaded.in' })).toBeVisible();
  await data.getByRole('button', { name: '保存修改' }).click();
  await expect(steps.getByText('保存中', { exact: true })).toBeVisible();
  finishSave();
  await expect(data.getByText(/已保存 3 组测试数据/)).toBeVisible();
  await expect(generate).toBeEnabled();
  await expect(data.getByText('pending.in')).toBeVisible();
  await expect(steps.getByText('保存中', { exact: true })).toHaveCount(0);
  await expect(steps.getByText('未保存', { exact: true })).toHaveCount(0);
  expect(writes).toEqual([
    {
      baseDigest: digest,
      testcases: [
        { name: 'saved', sourceName: 'saved' },
        { name: 'manual', input: '21', output: '42' },
        { name: 'uploaded', input: '2\n', output: '4\n' },
      ],
    },
  ]);
});

test('an archived problem is read-only', async ({ page }) => {
  const state = {
    problem: adminProblem({ status: 'ARCHIVED', visibility: 'PRIVATE' }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);

  await page.getByRole('button', { name: 'ZIP 导入', exact: true }).click();
  await expect(page.getByText('这道题已归档，当前为只读状态')).toBeVisible();
  await expect(page.getByLabel('测试数据 ZIP')).toBeDisabled();
  await page.goto(`/admin/problems/${problemId}?panel=calibration`);
  await expect(page.getByLabel('CPU 时间')).toBeDisabled();
  await expect(page.getByRole('button', { name: '用标程标定' })).toHaveCount(0);
  await page.getByRole('button', { name: '题面', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 只读题目没有保存按钮，正文也不可编辑。
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('题目标题')).toHaveAttribute('readonly', '');
  await expect(
    page.getByRole('toolbar', { name: '出题步骤' }).locator('[data-slot="chip"]'),
  ).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '题目正文' })).toHaveAttribute(
    'contenteditable',
    'false',
  );
});

test('a long split preview follows sustained typing without moving focus or publishing', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      statementMarkdown: Array.from(
        { length: 40 },
        (_, i) =>
          `### 第 ${i + 1} 组约束\n\n给定 **两个整数**，返回它们的和。取值范围为 \`-1000 ≤ x ≤ 1000\`。`,
      ).join('\n\n'),
      samples: Array.from({ length: 12 }, (_, i) => ({
        ordinal: i + 1,
        input: `${i} ${i + 1}`,
        output: String(2 * i + 1),
        explanationMarkdown: '将两个整数相加。',
      })),
    }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto('/admin/problems/' + problemId);
  await page.getByRole('button', { name: '边写边看' }).click();
  const preview = page.getByRole('complementary', { name: '题面预览' });
  await expect(preview.getByRole('heading', { name: '第 40 组约束' })).toBeAttached();
  const title = page.getByRole('textbox', { name: '题目标题' });
  await title.fill('两数之和 ');
  await expect(preview.getByRole('heading', { name: '两数之和', exact: true })).toBeVisible();
  const suffix = 'Continuous input';
  await test.step('type the title and wait for the matching split preview', async () => {
    await title.pressSequentially(suffix);
    await expect(
      preview.getByRole('heading', { name: '两数之和 ' + suffix, exact: true }),
    ).toBeVisible();
  });
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('两数之和 ' + suffix);
  expect(state.requests).toEqual([]);
});

test('previews both the draft and saved statement of a private problem from the workbench and publish check', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      title: '两数之和',
      statementMarkdown: '给定 **两个整数**，计算它们的和。',
      visibility: 'PRIVATE',
      publishedAt: null,
    }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/admin/problems/${problemId}`);

  const title = page.getByRole('textbox', { name: '题目标题' });
  await title.fill('');
  const openPreview = page.getByRole('button', { name: '预览本次修改', exact: true });
  await openPreview.press('Enter');
  const preview = page.getByRole('dialog', { name: '题面预览' });
  await expect(preview.getByRole('heading', { name: '题面预览' })).toBeFocused();
  await expect(preview.getByRole('heading', { name: '（未填写标题）' })).toBeVisible();
  await preview.getByRole('tab', { name: '最近保存' }).click();
  await expect(preview.getByText(/最近一次保存/)).toBeVisible();
  await expect(preview.getByRole('heading', { name: '两数之和' })).toBeVisible();
  await expect(preview.locator('strong').getByText('两个整数')).toBeVisible();
  const sample = preview.getByRole('region', { name: '样例 1', exact: true });
  await expect(sample.locator('code')).toHaveText(['1 2', '3']);
  expect(
    await preview.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(openPreview).toBeFocused();
  await expect(title).toHaveValue('');

  await page.getByRole('button', { name: '公开检查', exact: true }).press('Enter');
  const checks = page.getByRole('region', { name: '检查与公开' });
  await expect(checks).toBeVisible();
  const nestedPreview = page.getByRole('button', { name: '预览本次修改' });
  await nestedPreview.press('Enter');
  await expect(preview.getByRole('tab', { name: '当前编辑' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await preview.getByRole('tab', { name: '最近保存' }).click();
  await expect(preview.getByRole('heading', { name: '两数之和' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(nestedPreview).toBeFocused();
  await expect(checks).toBeVisible();
  expect(state.requests).toEqual([]);
});

test('an output-free sample can still use input files while full verification explains its extra requirements', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      visibility: 'PRIVATE',
      publishedAt: null,
      testData: null,
      samples: [{ ordinal: 1, input: '1', output: '', explanationMarkdown: null }],
    }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.route('**/authoring/jobs', (route) => success(route, { items: [] }));
  await page.goto('/admin/problems/' + problemId + '?panel=test-data');
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  await expect(data.getByRole('region', { name: '测试文件列表' })).toBeVisible();
  await openDataTool(page, '高级生成与验题');
  const tool = page.getByRole('dialog', { name: '自动出题' });
  await expect(tool.getByText(/样例 1 输出缺少非空白字符/)).toBeVisible();
  await expect(tool.getByRole('button', { name: '生成并验题' })).toBeDisabled();
  await tool.getByRole('button', { name: '返回测试数据' }).click();
  await openDataTool(page, '用标程生成答案');
  const answers = page.getByRole('region', { name: '标程生成答案', exact: true });
  await expect(answers.getByRole('button', { name: '选择 .in 文件' })).toBeEnabled();
  expect(state.requests).toHaveLength(0);
});

test('saved standard programs fill the answer editor without overwriting typing during a later read', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', testData: null, publishedAt: null }),
    requests: [],
  };
  await mockBackend(page, state);
  let release: () => void = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  await page.route('**/package/materials', async (route) => {
    if (++reads === 2) await waiting;
    return success(route, {
      rowVersion: 4,
      references: [{ languageId: 'cpp', referenceSource: 'int main() { return 0; }' }],
      authoring: null,
      limitHints: [],
    });
  });
  await page.goto('/admin/problems/' + problemId + '?panel=test-data');
  await openDataTool(page, '用标程生成答案');
  const tool = page.getByRole('region', { name: '标程生成答案', exact: true });
  const editor = tool.getByRole('textbox', { name: 'C++ 生成答案的标程' });
  await expect(editor).toContainText('int main() { return 0; }');
  await expect(tool.getByRole('button', { name: '放弃本次输入' })).toHaveCount(0);
  await tool.getByRole('tab', { name: '任务记录' }).click();
  await tool.getByRole('tab', { name: '标程生成答案' }).click();
  await expect.poll(() => reads).toBe(2);
  await expect(tool.getByRole('button', { name: '生成候选答案' })).toBeDisabled();
  await editor.fill('int main() { return 2; }');
  release();
  await expect(tool.getByRole('button', { name: '生成候选答案' })).toBeEnabled();
  await tool.getByRole('tab', { name: '任务记录' }).click();
  await tool.getByRole('tab', { name: '标程生成答案' }).click();
  await expect(editor).toHaveText('int main() { return 2; }');
  expect(reads).toBe(2);
  expect(state.requests).toEqual([]);
});

async function mockAnswerGeneration(
  page: Page,
  cases: { name: string; input: string; output: string }[],
) {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', testData: null, publishedAt: null }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  const job = {
    id: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65773',
    mode: 'ANSWERS_ONLY',
    kind: 'BUILD',
    status: 'SUCCEEDED',
    stage: 'COMPLETE',
    rowVersion: 4,
    attempt: 1,
    createdAt: time,
    updatedAt: time,
    appliedAt: null as string | null,
  };
  const detail = {
    job,
    proposal: null,
    errorCode: null,
    reportAvailable: true,
    buildResult: {
      schemaVersion: 1,
      mode: 'ANSWERS_ONLY',
      status: 'SUCCEEDED',
      stage: 'EXPORT',
      testDataDigest: digest,
      testcaseCount: cases.length,
      languages: [{ languageId: 'cpp', verdict: 'RAN', status: 'NOT_RUN' }],
    },
  };
  const base = '**/api/admin/problems/' + problemId + '/authoring/jobs';
  const builds: unknown[] = [];
  await page.route(base, (route) => {
    if (route.request().method() === 'GET')
      return success(route, { items: builds.length ? [job] : [] });
    builds.push(route.request().postDataJSON());
    return success(route, detail);
  });
  const path = base + '/' + job.id;
  await page.route(path, (route) => success(route, detail));
  await page.route(path + '/comparison', (route) =>
    success(route, {
      status: 'NO_BASELINE',
      expectedDigest: null,
      actualDigest: digest,
      changes: [],
    }),
  );
  let invalid = true;
  await page.route(path + '/candidate?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('testDataDigest')).toBe(digest);
    const ordinal = Number(params.get('ordinal'));
    const mismatch = ordinal === 2 && invalid;
    if (mismatch) invalid = false;
    return success(route, {
      testDataDigest: mismatch ? 'e'.repeat(64) : digest,
      names: cases.map(({ name }) => name),
      ordinal,
      input: cases[ordinal - 1]?.input,
      output: cases[ordinal - 1]?.output,
    });
  });
  await page.route(path + '/apply', (route) => {
    expect(route.request().postDataJSON()).toEqual({ rowVersion: 4, testDataDigest: digest });
    job.appliedAt = time;
    const applied = {
      ...testData,
      testcaseCount: cases.length,
      manifest: { ...testData.manifest, testcaseCount: cases.length },
    };
    state.problem = adminProblem({ visibility: 'PRIVATE', publishedAt: null, testData: applied });
    return success(route, applied);
  });
  return { state, job, builds };
}

test('applied inputs with a saved reference no longer block leaving the workbench', async ({
  page,
}) => {
  const { state } = await mockAnswerGeneration(page, [{ name: '01', input: '2 3', output: '5' }]);
  await page.route('**/api/admin/problems?**', (route) =>
    success(
      route,
      { items: [{ ...state.problem, hasTestData: !!state.problem.testData }] },
      { pagination: { kind: 'page', page: 1, size: 20, totalElements: 1, totalPages: 1 } },
    ),
  );
  await page.route('**/package/materials', (route) =>
    success(route, {
      rowVersion: 4,
      references: [{ languageId: 'cpp', referenceSource: 'int main(){}' }],
      authoring: null,
      limitHints: [],
    }),
  );
  await page.goto('/admin/problems/' + problemId + '?panel=test-data');
  await openDataTool(page, '用标程生成答案');
  const tool = page.getByRole('region', { name: '标程生成答案', exact: true });
  await tool.getByLabel('选择输入文件').setInputFiles({
    name: '01.in',
    mimeType: 'text/plain',
    buffer: Buffer.from('2 3'),
  });
  await tool.getByRole('button', { name: '生成候选答案' }).click();
  await tool.getByRole('button', { name: '应用到草稿' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '应用到草稿' }).click();
  await tool.getByRole('button', { name: '设置运行限制' }).click();
  await backToProblems(page).click();
  await expect(page).toHaveURL((url) => url.pathname === '/admin/problems');
  await expect(
    page.getByRole('main').getByRole('link', { name: state.problem.title, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('@core an admin generates answers from input files, reviews, applies and reuses the solution for calibration', async ({
  page,
}) => {
  const cases = [
    { name: '02', input: ' 2 3\r\n', output: '5\r\n' },
    { name: '01', input: '', output: '' },
    { name: '03', input: ' 4 5\n', output: '9\n' },
    { name: '04', input: '1 0\n', output: '1\n' },
    { name: '05', input: '2 0\n', output: '2\n' },
    { name: '06', input: '3 0\n', output: '3\n' },
  ];
  const { state, job, builds } = await mockAnswerGeneration(page, cases);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/admin/problems/' + problemId);
  await page.getByRole('button', { name: '测试数据', exact: true }).click();
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  for (const name of ['手写测试点', '选择文件', 'ZIP 导入'])
    await expect(data.getByRole('button', { name, exact: true })).toBeEnabled();
  await data.getByRole('button', { name: '程序工具' }).press('Enter');
  await expect(page.getByRole('menuitem', { name: '用标程生成答案' })).toBeEnabled();
  await page.getByRole('menuitem', { name: '高级生成与验题' }).press('Enter');
  const advanced = page.getByRole('dialog', { name: '自动出题' });
  await expect(advanced.getByRole('textbox', { name: '生成器', exact: true })).toBeVisible();
  await advanced.getByRole('button', { name: '返回测试数据' }).click();
  await openDataTool(page, '用标程生成答案');
  const tool = page.getByRole('region', { name: '标程生成答案', exact: true });
  await expect(advanced).toBeHidden();
  await expect(tool.getByRole('tab')).toHaveCount(2);
  await expect(tool.getByRole('tab', { name: '标程生成答案' })).toBeFocused();
  const files = tool.getByLabel('选择输入文件');
  const file = { name: '02.in', mimeType: 'text/plain', buffer: Buffer.from(' 2 3\r\n') };
  await files.setInputFiles([file, { ...file, name: '01.in', buffer: Buffer.from('') }]);
  await expect(tool.getByLabel('文件主名')).toHaveValue('02');
  await files.setInputFiles([file]);
  await expect(tool.getByText(/测试点名称重复/)).toBeVisible();
  const duplicate = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['1 2'], '01.in', { type: 'text/plain' }));
    return transfer;
  });
  await tool
    .getByRole('region', { name: '输入文件拖放区' })
    .dispatchEvent('drop', { dataTransfer: duplicate });
  await duplicate.dispose();
  await expect(tool.getByText(/01\.in.*测试点名称重复/)).toBeVisible();
  await tool.getByRole('button', { name: '手填输入' }).click();
  await expect(tool.getByRole('textbox', { name: '输入内容' })).toBeFocused();
  await tool.getByLabel('输入内容').fill(' 4 5\n');
  await files.setInputFiles(
    cases
      .slice(3)
      .map(({ name, input }) => ({ ...file, name: name + '.in', buffer: Buffer.from(input) })),
  );
  await expect(tool.getByLabel('文件主名')).toHaveValue('04');
  await tool.getByRole('button', { name: '生成候选答案' }).click();
  await expect(tool.getByText('请填写或载入标准程序。')).toBeVisible();
  const solution = 'int main() {}';
  await tool.getByRole('textbox', { name: 'C++ 生成答案的标程' }).fill(solution);
  await tool.getByRole('button', { name: '返回测试数据' }).click();
  const resume = data.getByRole('button', { name: '继续编辑标程' });
  await expect(resume).toBeFocused();
  await resume.press('Enter');
  await expect(tool.getByRole('textbox', { name: 'C++ 生成答案的标程' })).toContainText(solution);
  expect(await tool.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await tool.getByRole('button', { name: '生成候选答案' }).click();
  await expect(tool.getByText(/仅运行了标准程序，未独立验题/)).toBeVisible();
  await expect(tool.getByText(/验题通过/)).toHaveCount(0);
  expect(builds).toEqual([
    {
      kind: 'BUILD',
      rowVersion: 4,
      input: {
        mode: 'ANSWERS_ONLY',
        languageId: 'cpp',
        referenceSource: solution,
        limits: { cpuNs: 1000000000, clockNs: 3000000000, memoryBytes: 268435456 },
        cases: cases.map(({ name, input }) => ({ name, input })),
      },
    },
  ]);
  const apply = tool.getByRole('button', { name: '应用到草稿' });
  const preview = tool.getByRole('region', { name: '候选测试数据' });
  await expect(preview.getByLabel('02.out 原文')).toHaveText('5');
  expect(await preview.getByLabel('02.in 原文').textContent()).toBe(' 2 3\r\n');
  await expect(tool.getByRole('link', { name: '查看报告' })).toBeVisible();
  const points = preview.getByRole('listbox', { name: '候选测试点' });
  await points.getByRole('option').first().press('ArrowDown');
  await expect(preview.getByRole('alert')).toBeVisible();
  await expect(preview.getByLabel('02.out 原文')).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await preview.getByRole('button', { name: '重新读取候选' }).press('Enter');
  await expect(preview.getByLabel('01.out 原文')).toHaveText('空文件');
  await points.getByRole('option', { name: '03' }).click();
  await expect(preview.getByLabel('03.out 原文')).toHaveText('9');
  expect(await tool.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });
  await points.getByRole('option').last().click();
  await expect(preview.getByLabel('06.out 原文')).toHaveText('3');
  await apply.focus();
  for (const width of [360, 1280, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(points.getByRole('option', { name: '06', selected: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(preview.getByLabel('06.in 原文')).toHaveText('3 0');
    await expect(preview.getByLabel('06.out 原文')).toHaveText('3');
    await expect(apply).toBeFocused();
  }
  await apply.click();
  const confirmation = page.getByRole('dialog', { name: '应用标程生成的答案' });
  await confirmation.getByRole('button', { name: '取消' }).click();
  expect(job.appliedAt).toBeNull();
  await apply.click();
  await confirmation.getByRole('button', { name: '应用到草稿' }).press('Enter');
  await tool.getByRole('button', { name: '设置运行限制' }).click();
  await backToProblems(page).click();
  const leave = page.getByRole('dialog', { name: '离开前确认未提交内容' });
  await expect(leave).toContainText('临时填写的标程或限制');
  await expect(leave).not.toContainText('输入尚未应用');
  await leave.getByRole('button', { name: '留在工作台' }).click();
  const calibration = page.getByRole('region', { name: '运行限制', exact: true });
  await calibration.getByRole('button', { name: '用标程标定' }).click();
  const reference = calibration.getByRole('textbox', { name: /参考程序编辑器/ });
  await expect(reference).not.toContainText(solution);
  await calibration.getByRole('button', { name: '载入生成答案页的标程草稿' }).click();
  await expect(reference).toContainText(solution);
  expect(job.appliedAt).toBe(time);
  expect(state.requests).toEqual([]);
});

test('generation checks the CORE driver and only offers calibration for the current dataset', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      visibility: 'PRIVATE',
      codeMode: 'CORE',
      publishedAt: null,
      allowedLanguages: [
        { id: 'cpp', displayName: 'C++', starterCode: '', solutionPrefix: '', judgeTemplate: null },
      ],
    }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  const job = {
    id: problemId,
    kind: 'BUILD',
    mode: 'ANSWERS_ONLY',
    status: 'SUCCEEDED',
    stage: 'COMPLETE',
    rowVersion: 4,
    attempt: 1,
    createdAt: time,
    updatedAt: time,
    appliedAt: time,
  };
  await page.route('**/authoring/jobs', (route) => success(route, { items: [job] }));
  await page.route('**/authoring/jobs/' + problemId, (route) =>
    success(route, {
      job,
      proposal: null,
      errorCode: null,
      reportAvailable: true,
      buildResult: {
        schemaVersion: 1,
        mode: 'ANSWERS_ONLY',
        status: 'SUCCEEDED',
        stage: 'EXPORT',
        testDataDigest: 'a'.repeat(64),
        testcaseCount: 1,
        languages: [{ languageId: 'cpp', status: 'NOT_RUN', verdict: 'RAN' }],
      },
    }),
  );
  await page.goto('/admin/problems/' + problemId + '?panel=test-data');
  const data = page.getByRole('region', { name: '测试数据', exact: true });
  await expect(data.getByRole('button', { name: '程序工具' })).toBeVisible();
  await openDataTool(page, '用标程生成答案');
  const tool = page.getByRole('region', { name: '标程生成答案', exact: true });
  await expect(tool.getByRole('alert').filter({ hasText: /程序区补齐驱动/ })).toBeVisible();
  await expect(tool.getByRole('button', { name: '生成候选答案' })).toBeDisabled();
  await tool.getByRole('tab', { name: '任务记录' }).click();
  await expect(tool.getByText(/当前整套数据与候选不同/)).toBeVisible();
  await expect(tool.getByRole('button', { name: '设置运行限制' })).toHaveCount(0);
  expect(state.requests).toHaveLength(0);
});

test('the active writing toolbar fits and inputs precede outputs at every width', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ inputDescriptionMarkdown: '读入一行整数。'.repeat(6) }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/admin/problems/' + problemId);
  const tools = page.getByRole('toolbar', { name: '题目正文格式' });
  const paste = page.getByRole('button', { name: '粘贴题面', exact: true });
  const content = page.getByRole('textbox', { name: '题目正文', exact: true });
  const pairs = [
    ['输入说明', '输出说明'],
    ['样例 1输入', '样例 1输出'],
  ] as const;
  for (const width of [320, 1152, 1366, 1440, 1680]) {
    await page.setViewportSize({ width, height: 720 });
    if (width === 1152) await page.getByRole('button', { name: '边写边看' }).click();
    if (width === 1680) await page.getByRole('button', { name: '关闭分屏' }).click();
    await content.focus();
    await expect(tools).toBeVisible();
    const toolbar = await tools.boundingBox();
    const action = await paste.boundingBox();
    const body = await content.boundingBox();
    if (!toolbar || !action || !body) throw new Error('Missing statement controls');
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(action.x);
    expect(toolbar.y + toolbar.height).toBeLessThanOrEqual(body.y);
    expect(action.y + action.height).toBeLessThanOrEqual(body.y);
    for (const [left, right] of pairs) {
      const a = await page.getByRole('textbox', { name: left, exact: true }).boundingBox();
      const b = await page.getByRole('textbox', { name: right, exact: true }).boundingBox();
      if (!a || !b) throw new Error('Missing editor');
      expect(a.x).toBeCloseTo(b.x, 0);
      expect(a.width).toBeCloseTo(b.width, 0);
      expect(a.y + a.height).toBeLessThanOrEqual(b.y);
    }
    await expect
      .poll(() => page.getByRole('main').evaluate((main) => main.scrollWidth - main.clientWidth))
      .toBeLessThanOrEqual(1);
  }
});

test('choosing a sample aligns the short split preview once and preserves manual reading', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({
      statementMarkdown: Array.from({ length: 28 }, (_, i) => '题目段落 ' + i).join('\n\n'),
      samples: Array.from({ length: 10 }, (_, i) => ({
        ordinal: i + 1,
        input: 'case-' + (i + 1),
        output: String(i + 1),
        explanationMarkdown: null,
      })),
    }),
    requests: [],
  };
  await mockBackend(page, state);
  await page.setViewportSize({ width: 1200, height: 490 });
  await page.goto('/admin/problems/' + problemId);
  await page.getByRole('button', { name: '边写边看' }).click();
  const preview = page.getByRole('complementary', { name: '题面预览' });
  const target = preview.getByRole('region', { name: '样例 9', exact: true });
  await expect(target).not.toBeInViewport();
  await page.getByRole('button', { name: '样例', exact: true }).click();
  const search = page.getByRole('searchbox', { name: '搜索样例' });
  await search.fill('case-9');
  await search.press('ArrowDown');
  await page.keyboard.press('Enter');
  const input = page.getByRole('textbox', { name: '样例 9输入', exact: true });
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
  await expect(target).toBeInViewport({ ratio: 1 });
  const controls = page.getByRole('navigation', { name: '工作台分区' });
  const groupLabel = page.locator('form').getByRole('heading', { name: '样例 9', exact: true });
  expect(await groupLabel.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(
    await controls.evaluate((el) => el.getBoundingClientRect().bottom),
  );
  await expect(
    page.getByRole('navigation', { name: '面包屑' }).getByRole('heading'),
  ).toBeInViewport();
  await preview.evaluate((el) => {
    el.scrollTop = 0;
  });
  await input.press('End');
  await page.keyboard.type(' edited');
  await expect(target).toContainText('case-9 edited');
  await expect(preview.getByRole('heading', { name: '已公开题目' })).toBeInViewport();
  await expect(input).toBeFocused();
  expect(state.requests).toEqual([]);
});

test('calibration can search many language IDs and names without widening the form', async ({
  page,
}) => {
  await mockBackend(page, {
    problem: adminProblem({
      visibility: 'PRIVATE',
      publishedAt: null,
      allowedLanguages: Array.from({ length: 24 }, (_, i) => ({
        id: 'lang' + i,
        displayName: '语言 ' + i + ' (long name for the complete runtime version)',
        starterCode: '',
      })),
    }),
    requests: [],
  });
  await page.setViewportSize({ width: 360, height: 630 });
  await page.goto('/admin/problems/' + problemId + '?panel=calibration');
  const choice = page.getByRole('button', { name: /基准语言$/ });
  await choice.click();
  const search = page.getByRole('searchbox', { name: '搜索语言' });
  await expect(search).toBeFocused();
  await search.fill('none');
  await expect(page.getByText('没有匹配的选项')).toBeVisible();
  await search.fill('语言 17');
  await expect(page.getByRole('option')).toHaveCount(1);
  await search.fill('LANG23');
  await page.getByRole('option', { name: /语言 23/ }).click();
  await expect(choice).toContainText('语言 23');
  await page.getByRole('button', { name: '用标程标定' }).click();
  await expect(page.getByRole('textbox', { name: /语言 23 .*参考程序编辑器/ })).toBeEditable();
  expect(
    await page.getByRole('main').evaluate((main) => main.scrollWidth - main.clientWidth),
  ).toBeLessThanOrEqual(1);
});

test('author compares an unsaved edit live without changing the published problem', async ({
  page,
}) => {
  const state = {
    problem: adminProblem(),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.goto('/admin/problems/' + problemId);
  await page.getByRole('button', { name: '边写边看' }).click();
  const title = page.getByRole('textbox', { name: '题目标题' });
  await title.fill('实时预览草稿');
  await expect(
    page.getByRole('complementary').getByRole('heading', { name: '实时预览草稿' }),
  ).toBeInViewport();
  await expect(title).toBeFocused();
  const stages = page.getByRole('toolbar', { name: '出题步骤' });
  await page.getByRole('button', { name: '程序配置', exact: true }).click();
  await expect(page.getByRole('complementary', { name: '题面预览' })).toBeHidden();
  await expect(title).toBeHidden();
  await stages.getByRole('button', { name: '题面', exact: true }).click();
  await expect(title).toBeFocused();
  await expect(page.getByRole('complementary', { name: '题面预览' })).toBeVisible();
  await page.getByRole('button', { name: '关闭分屏' }).click();
  await expect(title).toHaveValue('实时预览草稿');
  await expect(page.getByRole('button', { name: '保存题面并生效' })).toBeEnabled();
  expect(state.requests).toEqual([]);
});

test('create a draft then open the data workspace for ZIP and reference answers', async ({
  page,
}) => {
  const state = {
    problem: adminProblem({ visibility: 'PRIVATE', publishedAt: null, testData: null }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  await mockBackend(page, state);
  await page.route('**/api/admin/problems?**', (route) =>
    route.fulfill({
      json: {
        data: { items: [] },
        meta: {
          requestId,
          pagination: { kind: 'page', totalPages: 0, totalElements: 0, page: 1, size: 20 },
        },
      },
      headers: { 'X-Request-Id': requestId },
    }),
  );
  await page.route('**/api/admin/problems', (route) => {
    expect(route.request().postDataJSON()).not.toHaveProperty('start');
    return success(route, state.problem);
  });
  await page.route('**/authoring/jobs', (route) => success(route, { items: [] }));
  await page.route('**/package/materials', (route) =>
    success(route, { rowVersion: 4, references: [], authoring: null, limitHints: [] }),
  );
  await page.goto('/admin/problems');
  await page.getByRole('button', { name: '新建题目' }).click();
  await page.getByLabel('题目标题').fill(state.problem.title);
  await page.getByLabel('题目标识').fill(state.problem.slug);
  await page.getByRole('button', { name: /初始语言\*?$/ }).click();
  await page.getByRole('option', { name: 'C++' }).click();
  await expect(page.getByRole('checkbox', { name: '创建后直接准备测试数据' })).toHaveCount(0);
  await page.getByRole('button', { name: '创建题目' }).click();
  await expect(page.getByRole('textbox', { name: '题目正文' })).toBeVisible();
  const data = page
    .getByRole('navigation', { name: '工作台分区' })
    .getByRole('button', { name: '测试数据' });
  await data.click();
  await expect(page.getByRole('region', { name: '测试文件列表' })).toBeVisible();
  await page.getByRole('button', { name: 'ZIP 导入', exact: true }).click();
  const zip = page.getByRole('button', { name: '选择 ZIP', exact: true });
  await expect(zip).toBeFocused();
  await page.getByRole('button', { name: '返回文件列表' }).press('Enter');
  await expect(page.getByRole('button', { name: 'ZIP 导入', exact: true })).toBeFocused();
  const inputs = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['    3 4\n'], 'sample.in'));
    return transfer;
  });
  const list = page.getByRole('region', { name: '测试文件列表' });
  await expect(list.getByRole('button', { name: '手写测试点' })).toBeVisible();
  await expect(list.getByRole('button', { name: '用标程生成答案' })).toHaveCount(0);
  const files = page.waitForEvent('filechooser');
  await list.getByRole('button', { name: '选择文件' }).click();
  await (await files).setFiles([]);
  await list.dispatchEvent('drop', { dataTransfer: inputs });
  const pending = list.getByRole('region', { name: '待生成答案的输入' });
  await expect(pending.getByText('sample.in')).toBeVisible();
  await expect(page.getByRole('button', { name: '保存修改' })).toHaveCount(0);
  await pending.getByRole('button', { name: '取消选择' }).click();
  await expect(pending).toBeHidden();
  await list.dispatchEvent('drop', { dataTransfer: inputs });
  await inputs.dispose();
  await pending.getByRole('button', { name: '用标程生成答案' }).press('Enter');
  await expect(page.getByRole('tab', { name: '标程生成答案' })).toBeFocused();
  await expect(page.getByLabel('文件主名')).toHaveValue('sample');
  await expect(page.getByLabel('输入内容')).toHaveValue('    3 4\n');
  await page.getByRole('button', { name: '返回测试数据' }).click();
  await expect(page.getByRole('button', { name: '继续编辑标程', exact: true })).toBeFocused();
  await expect(pending).toBeHidden();
  await page.getByLabel('测试点文件').setInputFiles({
    name: 'extra.in',
    mimeType: 'text/plain',
    buffer: Buffer.from('5 6'),
  });
  await pending.getByRole('button', { name: '用标程生成答案' }).click();
  await expect(page.getByLabel('文件主名')).toHaveValue('extra');
  await expect(page.getByLabel('输入内容')).toHaveValue('5 6');
  await expect(page.getByText('测试输入 · 2 组')).toBeVisible();
  expect(state.requests).toEqual([]);
});

function privateEditingSession() {
  return {
    problem: adminProblem({ visibility: 'PRIVATE', publishedAt: null, testData: null }),
    requests: [] as { method: string; path: string; body: unknown }[],
  };
}

async function holdFirstEdit(page: Page) {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  let reads = 0;
  await page.route('**/api/admin/problems/' + problemId, async (route) => {
    if (route.request().method() === 'GET') reads++;
    if (route.request().method() === 'PATCH' && ++writes === 1) await pending;
    await route.fallback();
  });
  return { release, writes: () => writes, reads: () => reads };
}

function backToProblems(page: Page) {
  return page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题目', exact: true });
}

test('private edits flush on a single return, preserving input typed during the first write', async ({
  page,
}) => {
  const state = privateEditingSession();
  await mockBackend(page, state);
  const pending = await holdFirstEdit(page);
  await page.route('**/api/admin/problems?**', (route) =>
    success(
      route,
      { items: [{ ...state.problem, hasTestData: false }] },
      {
        pagination: { kind: 'page', page: 1, size: 20, totalElements: 1, totalPages: 1 },
      },
    ),
  );
  await page.goto('/admin/problems/' + problemId);
  const title = page.getByLabel('题目标题');
  await title.fill('第一版');
  await title.press('ControlOrMeta+s');
  await expect.poll(pending.writes).toBe(1);
  await title.fill('第二版');
  await backToProblems(page).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('正在保存…')).toBeVisible();
  pending.release();
  await expect(page.getByRole('link', { name: '第二版', exact: true })).toBeVisible();
  expect(state.requests.map((item) => item.body)).toEqual([
    expect.objectContaining({ title: '第一版', rowVersion: 4 }),
    expect.objectContaining({ title: '第二版', rowVersion: 5 }),
  ]);
  expect(pending.reads()).toBe(1);
});

test('@core a failed save on immediate return keeps the draft, allows retry and never auto-discards', async ({
  page,
}) => {
  const state = privateEditingSession();
  await mockBackend(page, state);
  await page.goto('/admin/problems/' + problemId);
  const title = page.getByLabel('题目标题');
  await expect(title).toBeVisible();
  let writes = 0;
  await page.route('**/api/admin/problems/' + problemId, async (route) => {
    if (route.request().method() === 'PATCH' && ++writes === 1) return route.abort('failed');
    await route.fallback();
  });
  await title.fill('不要丢失我');
  await backToProblems(page).click();
  const dialog = page.getByRole('dialog', { name: '离开前确认未提交内容' });
  await expect(dialog).toContainText('保存失败');
  expect(writes).toBe(1);
  await dialog.getByRole('button', { name: '留在工作台' }).click();
  await expect(title).toHaveValue('不要丢失我');
  await page.getByRole('button', { name: '重试保存', exact: true }).click();
  await expect.poll(() => state.problem.title).toBe('不要丢失我');
  await expect(page.getByText(/^已保存/)).toBeVisible();
  expect(writes).toBe(2);
});

test('editing a sample keeps every step in place and data preparation stays interactive during save', async ({
  page,
}) => {
  const state = privateEditingSession();
  state.problem.samples = [];
  await mockBackend(page, state);
  const pending = await holdFirstEdit(page);
  await page.route('**/authoring/jobs', (route) => success(route, { items: [] }));
  await page.goto('/admin/problems/' + problemId);
  const steps = page.getByRole('toolbar', { name: '出题步骤' });
  await page.getByRole('button', { name: '添加样例' }).click();
  const input = page.getByRole('textbox', { name: '样例 1输入', exact: true });
  await expect(input).toBeFocused();
  const positions = () =>
    steps.getByRole('button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return [x, y, width, height];
      }),
    );
  const before = await positions();
  await input.fill('123');
  await expect(steps.getByRole('button', { name: '测试数据' })).toHaveAccessibleDescription(
    '待准备',
  );
  expect(await positions()).toEqual(before);
  await steps.getByRole('button', { name: '测试数据' }).click();
  const menu = page.getByRole('button', { name: '程序工具', exact: true });
  for (const name of ['手写测试点', '选择文件', 'ZIP 导入']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeEnabled();
  }
  await menu.click();
  await expect(page.getByRole('menuitem', { name: '高级生成与验题' })).toBeEnabled();
  await page.getByRole('menuitem', { name: '用标程生成答案' }).click();
  const tool = page.getByRole('region', { name: '标程生成答案', exact: true });
  await tool.getByRole('button', { name: '手填输入' }).click();
  await expect(tool.getByLabel('输入内容')).toBeEditable();
  await expect(tool.getByRole('button', { name: '生成候选答案' })).toBeDisabled();
  await tool.getByRole('button', { name: '返回测试数据' }).click();
  await page.getByRole('button', { name: '手写测试点', exact: true }).click();
  const name = page.getByLabel('测试点名称');
  await name.fill('01');
  await name.press('Enter');
  const file = page.getByRole('textbox', { name: '01.in' });
  await file.fill('4 5');
  const save = page.getByRole('button', { name: /保存修改/ });
  await expect(save).toBeDisabled();
  expect(pending.writes()).toBe(1);
  pending.release();
  await expect(save).toBeEnabled();
  await expect(
    page.getByRole('status').filter({ hasText: /自动保存|已保存 \d{1,2}:/ }),
  ).toHaveCount(0);
  await expect(file).toHaveText('4 5');
  await file.press('ArrowLeft');
  await steps.getByRole('button', { name: '题面', exact: true }).click();
  await expect(input).toBeFocused();
  await steps.getByRole('button', { name: '测试数据' }).click();
  await expect(file).toBeFocused();
  await page.keyboard.insertText('0');
  await expect(file).toHaveText('4 05');
  await backToProblems(page).click();
  const leave = page.getByRole('dialog', { name: '离开前确认未提交内容' });
  await expect(leave).toContainText('测试数据的修改尚未保存');
  await expect(leave).toContainText('生成答案的输入尚未应用');
  expect(state.requests.map((item) => item.method)).toEqual(['PATCH']);
  expect(pending.reads()).toBe(1);
});

test('large file lists keep cross-page selection and return to the last edited pair', async ({
  page,
}) => {
  const names = Array.from({ length: 130 }, (_, index) => String(index + 1).padStart(3, '0'));
  const state = { problem: privateProblem(names, digest), requests: [] };
  await mockBackend(page, state);
  await page.route(`**/api/admin/problems/${problemId}/test-data/files/*?digest=*`, (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'X-Request-Id': requestId, 'Content-Length': '2' },
      body: Buffer.from('42'),
    }),
  );
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto(`/admin/problems/${problemId}?panel=test-data`);
  const files = page.getByRole('region', { name: '测试文件列表' });
  const next = files.getByRole('button', { name: '下一页' });
  const previous = files.getByRole('button', { name: '上一页' });
  const search = page.getByRole('searchbox', { name: '筛选测试点' });
  const box = (name: string) => files.getByRole('checkbox', { name: '选择测试点 ' + name });
  const button = (name: string) => files.getByRole('button', { name, exact: true });
  await expect(next).toBeInViewport({ ratio: 1 });
  await files.getByRole('checkbox', { name: '选择第 1 页全部 64 组测试点' }).press('Space');
  await expect(button('更新答案')).toBeEnabled();
  await next.click();
  await expect(box('065')).not.toBeChecked();
  await box('065').press('Space');
  await expect(
    files.getByRole('status').filter({ hasText: '已选 65 组' }).getByText('本页外 64 组'),
  ).toBeVisible();
  await expect(button('更新答案')).toBeDisabled();
  await expect(files.getByText('每次最多更新 64 组答案。')).toBeVisible();
  await search.fill('130.out');
  await expect(button('130.in')).toBeVisible();
  await expect(
    files.getByRole('status').filter({ hasText: '已选 65 组' }).getByText('筛选外 65 组'),
  ).toBeVisible();
  await search.clear();
  await expect(box('001')).toBeChecked();
  await button('取消勾选').click();
  await next.click();
  await expect(box('065')).not.toBeChecked();
  await expect(button('065.in')).toBeInViewport({ ratio: 1 });
  await button('测试点操作 065').click();
  await page.getByRole('menuitem', { name: '上移测试点' }).click();
  await expect(button('065.in')).toBeFocused();
  await expect(previous).toBeDisabled();
  await expect(button('065.in')).toBeInViewport({ ratio: 1 });
  await next.click();
  await expect(button('064.in')).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('064.out').click();
  const sidebar = page.getByRole('complementary', { name: '测试点列表' });
  await sidebar.getByRole('button', { name: '130', exact: true }).click();
  await page.getByRole('textbox', { name: '130.out' }).fill('7');
  await page.getByRole('button', { name: '返回文件列表' }).click();
  await expect(button('130.out')).toBeFocused();
  await expect(button('130.out')).toHaveAccessibleDescription('已修改');
  await expect(next).toBeDisabled();
  expect(state.requests).toHaveLength(0);
});
