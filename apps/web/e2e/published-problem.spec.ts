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
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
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
    },
  );
}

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

  await expect(page.getByText('这道题已公开')).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: '工作台分区' }).locator('[aria-current="step"]'),
  ).toHaveCount(0);
  await expect(page.getByText('保存会立即对学生生效')).toBeVisible();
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
  await page.getByRole('button', { name: '重新标定', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '标定', exact: true });
  await expect(dialog.getByRole('button', { name: '运行参考程序标定' })).toBeInViewport({
    ratio: 1,
  });
  await dialog.getByRole('button', { name: '载入已保存标程' }).click();
  const editor = dialog.getByRole('textbox', { name: 'C++ 参考程序编辑器' });
  await expect(editor).toContainText('int main() {}');
  await editor.press('Meta+s');
  await editor.press('Control+s');
  await expect(dialog.getByText('先保存题目修改。')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '预览本次修改' }).click();
  const preview = page.getByRole('dialog', { name: '学生视角预览' });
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
  const open = page.getByRole('button', { name: /^自动出题/ });
  await open.click();
  const tool = page.getByRole('dialog', { name: '自动出题' });
  await tool.getByRole('tab', { name: '生成数据' }).click();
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
  await open.click();
  await expect(generator).toContainText('return 0;');
  await page.setViewportSize({ width: 320, height: 720 });
  for (const name of ['工具程序', '测试点', '语言与标程', '高级 JSON']) {
    await tool.getByRole('tab', { name, exact: true }).click();
    const panel = tool.getByRole('tabpanel', { name: '生成数据 · 临时' });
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
  await expect(tool.getByRole('tab', { name: '生成数据', exact: true })).toBeVisible();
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
  await page.getByRole('button', { name: '自动出题' }).click();
  const tool = page.getByRole('dialog', { name: '自动出题' });
  await tool.getByRole('tab', { name: '生成数据' }).click();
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
  await added.fill('new input');
  await page.getByRole('button', { name: '将样例 2复制为新样例' }).press('Enter');
  const copy = page.getByRole('textbox', { name: '样例 3输入' });
  await expect(copy).toBeFocused();
  await expect(copy).toContainText('new input');
  await expect(added).toContainText('new input');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  expect(state.requests).toHaveLength(0);
});

test('desktop section navigation follows a long statement when scrolling to its last editor and back', async ({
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
  const statement = nav.getByRole('button', { name: '题面', exact: true });
  const language = nav.getByRole('button', { name: '语言', exact: true });
  await page.getByRole('textbox', { name: '题目标题' }).click();
  await expect(statement).toHaveAttribute('aria-current', 'location');
  await page.mouse.wheel(0, 10000);
  await expect(page.getByRole('region', { name: '题目语言配置' })).toBeInViewport();
  await expect(language).toHaveAttribute('aria-current', 'location');
  await page.mouse.wheel(0, -10000);
  await expect(page.getByRole('textbox', { name: '题目标题' })).toBeInViewport();
  await expect(statement).toHaveAttribute('aria-current', 'location');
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
  const preparation = nav.getByRole('button', { name: '判题准备', exact: true });
  const review = page.getByRole('dialog', { name: '检查与公开' });
  await page.getByRole('button', { name: '公开检查失败', exact: true }).press('Enter');
  await expect(review.getByRole('alert')).toBeVisible();
  stage = 'calibration';
  await review.getByRole('button', { name: '重新检查' }).press('Enter');
  await expect(review.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(review).toBeHidden();
  await preparation.press('Enter');
  const calibrate = page.getByRole('button', { name: '标定 C++', exact: true });
  await expect(page.getByText(/C\+\+ · 覆盖标定只影响这门语言/)).toBeVisible();
  await calibrate.press('Enter');
  const calibration = page.getByRole('dialog', { name: '标定', exact: true });
  await expect(calibration.getByRole('combobox', { name: '标定语言' })).toContainText('C++');
  await expect(calibration.getByRole('combobox', { name: '标定方式' })).toContainText('覆盖标定');
  await expect(
    calibration.getByRole('heading', { name: /^(标定用正确解法|运行限制)$/ }),
  ).toHaveText(['标定用正确解法', '运行限制']);
  await expect(calibration.getByRole('textbox', { name: 'C++ 参考程序编辑器' })).toBeEditable();
  await page.keyboard.press('Escape');
  await expect(calibration).toBeHidden();
  stage = 'ready';
  await page.reload();
  await page.getByRole('button', { name: '可以公开', exact: true }).press('Enter');
  await expect(review.getByText('2 组测试数据 · 可作答语言 C++')).toBeVisible();
  await expect(review.getByRole('button', { name: '公开题目', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
  expect(state.requests).toHaveLength(0);
});

test('an autosave conflict keeps local edits and asks before leaving until the latest version is loaded', async ({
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
  expect(pageErrors).toEqual([]);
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
  await page
    .getByRole('region', { name: '判题准备', exact: true })
    .getByRole('button', { name: '可以公开', exact: true })
    .click();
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
  const confirm = page.getByRole('dialog', { name: '导入公开题目的测试数据' });
  await expect(confirm).toContainText('data.zip');
  await expect(confirm).toContainText('重新标定前学生无法提交');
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
  await confirm.getByRole('button', { name: '确认导入', exact: true }).click();

  await expect.poll(() => state.requests.find((item) => item.method === 'PUT')).toBeTruthy();
  expect(state.requests.find((item) => item.method === 'PUT')?.path).toBe(
    `/api/admin/problems/${problemId}/test-data`,
  );
  await expect(page.getByText(/测试数据指纹已变化，请检查并重新标定/)).toBeVisible();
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
  await expect(page.getByText('1 个节点离线', { exact: true })).toBeVisible();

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
  await expect(page.getByRole('dialog', { name: '检查与公开' })).toBeVisible();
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
  await dialog.getByRole('tab', { name: 'first.out', exact: true }).click();
  await list.getByRole('button', { name: '02', exact: true }).click();
  await expect(dialog.getByRole('tab', { name: '02.out', selected: true })).toBeVisible();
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
  await expect(confirm).toContainText('保存后共 2 组');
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
  await expect(
    page.getByRole('navigation', { name: '工作台分区' }).locator('[aria-current="step"]'),
  ).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '题目正文' })).toHaveAttribute(
    'contenteditable',
    'false',
  );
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
  const preview = page.getByRole('dialog', { name: '学生视角预览' });
  await expect(preview.getByRole('heading', { name: '学生视角预览' })).toBeFocused();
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

  await page.getByRole('button', { name: /^(公开检查 \d|公开前先保存)/ }).press('Enter');
  const checks = page.getByRole('dialog', { name: '检查与公开' });
  const nestedPreview = checks.getByRole('button', { name: '预览本次修改' });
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
