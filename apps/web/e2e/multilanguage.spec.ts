import { expect, type Page, type Route, test } from '@playwright/test';
import axe from 'axe-core';

import type {
  AdminProblem,
  ProblemLanguageInput,
  SetProblemLimitsRequest,
} from '../src/generated/api/types.gen.js';

const problemId = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772';
const userId = 'd0e35399-6487-4ac8-8138-8d5bd60eb003';
const calibrationId = '273d4d76-103e-4978-a592-dd05ba776781';
const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const time = '2026-11-10T00:00:00Z';
const cpp = {
  id: 'cpp',
  displayName: 'C++',
  starterCode: 'int main() { return 0; }',
  judgeTemplate: null,
  solutionPrefix: null,
};
const c = {
  id: 'c',
  displayName: 'C',
  starterCode: 'int main(void) { return 0; }',
  judgeTemplate: null,
  solutionPrefix: null,
};
const pypy = {
  id: 'pypy',
  displayName: 'Python 3 (PyPy)',
  starterCode: 'a, b = map(int, input().split())\nprint(a + b)\n',
  judgeTemplate: null,
  solutionPrefix: null,
};
const java = {
  id: 'java',
  displayName: 'Java 21',
  starterCode: 'public class Main { public static void main(String[] args) {} }\n',
  judgeTemplate: null,
  solutionPrefix: null,
};

async function success(route: Route, data: unknown) {
  await route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({ data, meta: { requestId } }),
  });
}

async function backend(page: Page, role: 'ADMIN' | 'USER') {
  const problem: AdminProblem = {
    id: problemId,
    slug: 'multi-sum',
    title: '同题多语言求和',
    visibility: 'PRIVATE',
    status: 'ACTIVE',
    codeMode: 'ACM',
    statementMarkdown: '计算两数的和。',
    inputDescriptionMarkdown: '两个整数',
    outputDescriptionMarkdown: '输出和',
    constraintsMarkdown: null,
    hintMarkdown: null,
    difficulty: 'EASY',
    tags: [],
    samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null }],
    allowedLanguages: [cpp],
    testData: {
      digest: 'a'.repeat(64),
      testcaseCount: 1,
      totalBytes: 6,
      updatedAt: time,
      manifest: { testcaseCount: 1, totalBytes: 6, files: [] },
    },
    createdAt: time,
    updatedAt: time,
    publishedAt: null,
    rowVersion: 0,
  };
  const state = {
    problem,
    accountId: userId,
    ready: ['cpp', 'c'],
    calibration: { languageId: '', kind: '' },
    submissions: [] as { languageId: string; source: string }[],
    runs: [] as { languageId: string; source: string }[],
    failReadiness: false,
  };
  const row = (languageId: string) => ({
    id: calibrationId,
    problemId,
    problemTitle: problem.title,
    languageId,
    status: 'DONE',
    createdAt: time,
    verdict: 'AC',
    cpuNs: 1000000,
    memoryBytes: 4096,
    passedTestcaseCount: 1,
    executedTestcaseCount: 1,
    testcaseCount: 1,
  });
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      if (path === '/api/auth/session')
        return success(route, {
          authenticated: true,
          user: {
            id: state.accountId,
            username: 'multi-user',
            role,
            status: 'ACTIVE',
            passwordChangeRequired: false,
            createdAt: time,
            updatedAt: time,
            rowVersion: 0,
          },
        });
      if (path === `/api/admin/problems/${problemId}/authoring/jobs` && method === 'GET')
        return success(route, { items: [] });
      if (path === '/api/auth/csrf')
        return success(route, {
          token: 'csrf-token-that-is-long-enough',
          headerName: 'X-CSRF-Token',
        });
      if (path === '/api/admin/languages')
        return success(route, {
          items: [c, cpp, pypy, java].map((language) => ({
            id: language.id,
            displayName: language.displayName,
            solutionPrefix: '#include <stdio.h>\n',
            updatedAt: time,
          })),
        });
      if (path === `/api/admin/problems/${problemId}/languages`) {
        const body = route.request().postDataJSON() as {
          allowedLanguages: ProblemLanguageInput[];
          rowVersion: number;
        };
        expect(body.rowVersion).toBe(state.problem.rowVersion);
        state.problem = {
          ...state.problem,
          rowVersion: body.rowVersion + 1,
          allowedLanguages: body.allowedLanguages.map((input) => ({
            ...input,
            displayName:
              [c, cpp, pypy, java].find((language) => language.id === input.id)?.displayName ??
              input.id,
            solutionPrefix: null,
          })),
        };
        return success(route, state.problem);
      }
      if (path === `/api/admin/problems/${problemId}/limits`)
        return success(route, {
          languages: state.problem.allowedLanguages.map((language) => ({
            languageId: language.id,
            limitSource:
              language.id === 'cpp'
                ? 'BASE'
                : state.calibration.kind === 'OVERRIDE'
                  ? 'OVERRIDE'
                  : 'DERIVED',
            cpuNs: 1000000000,
            memoryBytes: 268435456,
            clockNs: null,
            calibrationId,
            cpuCapped: false,
            memoryCapped: false,
            unavailableReason: null,
          })),
        });
      if (path === `/api/admin/problems/${problemId}/calibration`) {
        const body = route.request().postDataJSON() as {
          languageId: string;
          kind: string;
          cpuNs: number;
          memoryBytes: number;
          clockNs: number | null;
        };
        state.calibration = body;
        return success(route, {
          id: calibrationId,
          problemId,
          languageId: body.languageId,
          kind: body.kind,
          status: 'VALID',
          cpuNs: body.cpuNs,
          memoryBytes: body.memoryBytes,
          clockNs: body.clockNs,
          testDataDigest: 'a'.repeat(64),
          benchmarkSummary: null,
          errorMessage: null,
          createdAt: time,
          updatedAt: time,
          rowVersion: 0,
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
            'ONLINE_JUDGE_NODE',
            'CALIBRATION',
          ].map((code) => ({ code, passed: true, message: `${code} 已通过` })),
          languages: state.problem.allowedLanguages.map((language) => ({
            languageId: language.id,
            ready: state.ready.includes(language.id),
            checks: [
              { code: 'LANGUAGE', passed: state.ready.includes(language.id), message: '语言状态' },
              { code: 'ONLINE_JUDGE_NODE', passed: true, message: '节点状态' },
              { code: 'CALIBRATION', passed: true, message: '标定状态' },
            ],
          })),
        });
      if (path === `/api/admin/problems/${problemId}/publish`) {
        state.problem = {
          ...state.problem,
          visibility: 'PUBLIC',
          publishedAt: time,
          rowVersion: state.problem.rowVersion + 1,
        };
        return success(route, state.problem);
      }
      if (path === `/api/admin/problems/${problemId}` && method === 'PATCH') {
        const body = route.request().postDataJSON() as { title: string; rowVersion: number };
        expect(body.rowVersion).toBe(state.problem.rowVersion);
        state.problem = { ...state.problem, title: body.title, rowVersion: body.rowVersion + 1 };
        return success(route, state.problem);
      }
      if (path === `/api/admin/problems/${problemId}`) return success(route, state.problem);
      if (path === '/api/problems/multi-sum/languages') {
        if (state.failReadiness)
          return route.fulfill({
            status: 503,
            contentType: 'application/problem+json',
            headers: { 'X-Request-Id': requestId },
            body: JSON.stringify({
              type: 'about:blank',
              title: '服务不可用',
              status: 503,
              code: 'SERVICE_UNAVAILABLE',
              meta: { requestId },
            }),
          });
        return success(route, {
          items: state.problem.allowedLanguages
            .filter((language) => state.ready.includes(language.id))
            .map(({ id, displayName, starterCode }) => ({ id, displayName, starterCode })),
        });
      }
      if (path === '/api/problems/multi-sum')
        return success(route, { ...state.problem, problemId });
      if (path === '/api/custom-runs') {
        const body = route.request().postDataJSON() as { languageId: string; source: string };
        state.runs.push(body);
        return success(route, {
          problemId,
          languageId: body.languageId,
          status: 'COMPLETED',
          cpuNs: 1_000_000,
          memoryBytes: 28 << 20,
          stdout: { text: '3', capturedBytes: 1, truncated: false },
          stderr: { text: '', capturedBytes: 0, truncated: false },
          effectiveLimits: { cpuNs: 1000000000, memoryBytes: 268435456, clockNs: 10000000000 },
        });
      }
      if (path === '/api/submissions' && method === 'POST') {
        const body = route.request().postDataJSON() as { languageId: string; source: string };
        state.submissions.push(body);
        return success(route, row(body.languageId));
      }
      if (path === `/api/submissions/${calibrationId}`)
        return success(route, row(state.submissions.at(-1)?.languageId ?? 'cpp'));
      throw new Error(`Unexpected API ${method} ${path}`);
    },
  );
  return state;
}

async function choose(page: Page, label: string, name: string) {
  await page.getByRole('button', { name: new RegExp(label + '$') }).click();
  await page.getByRole('option', { name, exact: true }).click();
}

async function downloadCode(page: Page, fileName: string) {
  await page.getByRole('button', { name: '代码操作', exact: true }).click();
  const menu = page.getByRole('menu', { name: '代码操作' });
  await expect(menu.getByRole('menuitem', { name: '恢复起始代码' })).toBeEnabled();
  const download = page.waitForEvent('download');
  await menu.getByRole('menuitem', { name: '下载代码', exact: true }).click();
  expect((await download).suggestedFilename()).toBe(fileName);
  await expect(menu).toBeHidden();
}

async function returnFromMobileRun(page: Page) {
  const panes = page.getByRole('tablist', { name: '答题区域' });
  await expect(panes.getByRole('tab', { name: '测试' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: '运行结果', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible();
  await panes.getByRole('tab', { name: '代码' }).click();
}

function stageButton(page: Page, name: '题面' | '程序') {
  if (name === '程序') return page.getByRole('button', { name: '程序配置', exact: true });
  return page.getByRole('toolbar', { name: '出题步骤' }).getByRole('button', { name, exact: true });
}

async function replaceCode(page: Page, name: string, source: string) {
  const editor = page.getByRole('textbox', {
    name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} 代码编辑器`),
  });
  await editor.focus();
  await editor.press('Control+a');
  if (source.includes('\n')) {
    // 多行按粘贴处理；Input.insertText 会被当成逐行键入，额外触发自动缩进。
    await editor.evaluate((target, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      target.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
      );
    }, source);
  } else {
    await page.keyboard.insertText(source);
  }
}

async function checkWorkbenchContrast(page: Page, scope: string) {
  await page.addScriptTag({ content: axe.source });
  for (const theme of ['浅色', '深色']) {
    await page.getByRole('button', { name: `切换到 ${theme}` }).click();
    await expect(page.locator('html')).toHaveAttribute(
      'data-theme',
      theme === '浅色' ? 'light' : 'dark',
    );
    await page.evaluate(() => document.fonts.ready);
    const failures = await page.evaluate(async (selector) => {
      const report = await (window as unknown as { axe: typeof axe }).axe.run(selector, {
        runOnly: {
          type: 'rule',
          values: ['color-contrast', 'button-name', 'label', 'nested-interactive'],
        },
      });
      return report.violations.flatMap(({ id, nodes }) =>
        nodes.map(({ target, failureSummary }) => ({ id, target, failureSummary })),
      );
    }, scope);
    expect(failures).toEqual([]);
  }
}

test('workbench secondary text and readiness remain legible in both themes', async ({ page }) => {
  const state = await backend(page, 'ADMIN');
  state.problem.allowedLanguages = [cpp, c, pypy];
  await page.goto(`/admin/problems/${problemId}?panel=languages`);
  const configured = page.getByRole('list', { name: '本题语言' });
  await expect(configured.getByRole('listitem')).toHaveCount(3);
  await expect(configured.getByText('可作答')).toHaveCount(2);
  await checkWorkbenchContrast(page, '#admin-main');
});

test('statement, tabs and run results remain legible in both themes', async ({ page }) => {
  const state = await backend(page, 'USER');
  state.problem = { ...state.problem, visibility: 'PUBLIC', allowedLanguages: [cpp, c] };
  await page.goto('/problems/multi-sum');
  await replaceCode(page, 'C++', 'int main() {}');
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible();
  await checkWorkbenchContrast(page, 'body');
});

test('publishing can repair a secondary language and return to its check', async ({ page }) => {
  const state = await backend(page, 'ADMIN');
  state.ready = ['cpp'];
  state.problem = {
    ...state.problem,
    codeMode: 'CORE',
    allowedLanguages: [
      { ...cpp, judgeTemplate: 'int main() {}', solutionPrefix: '\n' },
      { ...c, solutionPrefix: '\n' },
    ],
  };
  await page.goto(`/admin/problems/${problemId}?panel=publish`);
  const row = page
    .getByRole('list', { name: '各语言检查' })
    .getByRole('listitem')
    .filter({ hasText: 'C · 尚未就绪' });
  await row.getByRole('button', { name: 'C · 尚未就绪', exact: true }).press('Enter');
  await row.getByRole('button', { name: '配置 C', exact: true }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'C 驱动代码', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: '编辑 C', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: '返回公开检查' }).press('Enter');
  await expect(row).toBeFocused();
  await expect(page.getByRole('button', { name: '公开题目', exact: true })).toBeEnabled();
  expect(state.problem.rowVersion).toBe(0);
});

for (const canPublish of [true, false]) {
  test(`an over-budget language opens its own limits when publication is ${canPublish ? 'allowed' : 'blocked'}`, async ({
    page,
  }) => {
    const state = await backend(page, 'ADMIN');
    state.problem.allowedLanguages = [java, cpp];
    if (state.problem.testData) {
      state.problem.testData.testcaseCount = 5;
      state.problem.testData.manifest.testcaseCount = 5;
    }
    const reason = '5 个测试点的整题判题预算超过 3 分钟，请调低该语言的时间限制或减少测试点。';
    const languages = state.problem.allowedLanguages.map(({ id }) => ({
      languageId: id,
      ready: id === 'cpp' && canPublish,
      checks: [
        {
          code: 'LANGUAGE',
          passed: id === 'java' || canPublish,
          message: canPublish || id === 'java' ? '支持该语言' : '没有在线节点支持该语言',
        },
        { code: 'ONLINE_JUDGE_NODE', passed: true, message: '有在线节点' },
        {
          code: 'CALIBRATION',
          passed: id === 'cpp',
          message: id === 'cpp' ? '已设置基准限制' : reason,
        },
      ],
    }));
    await page.route('**/publish-check', (route) =>
      success(route, {
        ready: canPublish,
        checks: [
          ...['CONTENT', 'SAMPLES', 'TEST_DATA'].map((code) => ({
            code,
            passed: true,
            message: '正常',
          })),
          ...languages[canPublish ? 1 : 0]!.checks,
        ],
        languages,
      }),
    );
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(`/admin/problems/${problemId}?panel=publish`);
    const publish = page.getByRole('button', { name: '公开题目', exact: true });
    if (canPublish) {
      await expect(publish).toBeEnabled();
      await page.getByRole('button', { name: 'Java 21 · 尚未就绪', exact: true }).press('Enter');
      await expect(page.getByText(reason, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: '设置 Java 21 限制' }).press('Enter');
    } else {
      await expect(publish).toBeDisabled();
      await page.getByRole('button', { name: '设置运行限制', exact: true }).press('Enter');
    }
    await expect(page.getByRole('status').filter({ hasText: reason })).toBeVisible();
    await expect(page.getByText('未设置限制')).toHaveCount(0);
    await page.getByRole('textbox', { name: 'CPU 时间' }).fill('500');
    await expect(page.getByRole('status').filter({ hasText: reason })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '保存覆盖' })).toBeEnabled();
  });
}

test('a shared missing base is resolved once with an explicit choice of language', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem.allowedLanguages = [cpp, c, java];
  const checks = ['LANGUAGE', 'ONLINE_JUDGE_NODE', 'CALIBRATION'].map((code) => ({
    code,
    passed: code !== 'CALIBRATION',
    message: code === 'CALIBRATION' ? '缺少基础标定' : '正常',
  }));
  await page.route('**/publish-check', (route) =>
    success(route, {
      ready: false,
      checks: [
        ...['CONTENT', 'SAMPLES', 'TEST_DATA'].map((code) => ({
          code,
          passed: true,
          message: '已通过',
        })),
        ...checks,
      ],
      languages: state.problem.allowedLanguages.map(({ id }) => ({
        languageId: id,
        ready: false,
        checks,
      })),
    }),
  );
  await page.route('**/limits', (route) =>
    success(route, {
      languages: state.problem.allowedLanguages.map(({ id }) => ({
        languageId: id,
        limitSource: null,
        cpuNs: null,
        memoryBytes: null,
        clockNs: null,
        calibrationId: null,
        cpuCapped: false,
        memoryCapped: false,
        unavailableReason: id === 'java' ? 'NO_LIMIT_MODEL' : 'NO_CALIBRATION',
      })),
    }),
  );
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/admin/problems/${problemId}?panel=publish`);
  const choose = page.getByRole('button', { name: '选择基准语言 · 2 门' });
  await expect(choose).toBeVisible();
  await expect(
    page.getByRole('list', { name: '各语言检查' }).getByText('Java 21 · 尚未就绪'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '公开题目', exact: true })).toBeDisabled();
  await choose.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Java 21' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'C', exact: true }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'C 参考程序编辑器', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /基准语言$/ })).toContainText('C');
  await page.getByRole('button', { name: '返回公开检查' }).press('Enter');
  await expect(choose).toBeInViewport();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  expect(state.calibration.kind).toBe('');
});

test('touch authoring keeps the HeroUI controls and preview readable at 320px', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 680 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await context.newPage();
    await backend(page, 'ADMIN');
    await page.goto(`/admin/problems/${problemId}`);
    const editor = page.getByRole('textbox', { name: '题目正文', exact: true });
    await expect(editor.locator('p').first()).toHaveCSS('font-size', '16px');
    await expect(stageButton(page, '题面')).toHaveCSS('height', '40px');
    await editor.focus();
    await expect(page.getByRole('button', { name: '加粗', exact: true })).toHaveCSS(
      'height',
      '36px',
    );
    await expect(page.getByRole('textbox', { name: '题目标题', exact: true })).toHaveCSS(
      'font-size',
      '20px',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    for (const width of [320, 640]) {
      await page.setViewportSize({ width, height: 740 });
      for (const scale of [125, 150, 200]) {
        await page.evaluate((percent) => {
          document.documentElement.style.fontSize = percent + '%';
        }, scale);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        const main = page.getByRole('main');
        expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        for (const name of ['测试数据', '运行限制', '程序配置', '公开检查']) {
          const action = page.getByRole('button', { name, exact: true });
          await expect(action).toBeInViewport({ ratio: 1 });
          await action.click({ trial: true });
        }
      }
    }
    await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    await page.setViewportSize({ width: 320, height: 680 });
    await page.getByRole('button', { name: /^预览(本次修改|题面)$/ }).click();
    const preview = page.getByRole('dialog', { name: '题面预览' });
    await expect(preview.locator('[data-slot="prose"] p').first()).toHaveCSS('font-size', '16px');
  } finally {
    await context.close();
  }
});

test('admin adds C, overrides its derived limits and publishes with one ready language', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  await page.goto(`/admin/problems/${problemId}`);
  const languageSection = page.getByRole('region', { name: '题目语言配置', exact: true });
  const languages = stageButton(page, '程序');
  const basics = stageButton(page, '题面');
  await expect(basics).toHaveAttribute('aria-current', 'location');
  await expect(basics).toHaveCSS('font-size', '14px');
  await expect(page.getByRole('textbox', { name: '题目标题', exact: true })).toHaveCSS(
    'font-size',
    '24px',
  );
  const editor = page.getByRole('textbox', { name: '题目正文', exact: true });
  await expect(editor.locator('p').first()).toHaveCSS('font-size', '14px');
  await expect(basics).toHaveCSS('height', '36px');
  await editor.focus();
  await expect(page.getByRole('button', { name: '加粗', exact: true })).toHaveCSS('height', '32px');
  await expect(languageSection).toBeHidden();
  await languages.click();
  await expect(languageSection.getByRole('textbox', { name: 'C++ 起始代码' })).toBeVisible();
  const cppOption = languageSection.getByRole('button', { name: '编辑 C++', exact: true });
  const cOption = languageSection.getByRole('button', { name: '编辑 C', exact: true });
  await expect(cppOption).toHaveAccessibleDescription('可作答');
  await expect(
    languageSection.getByRole('list', { name: '本题语言' }).getByRole('listitem'),
  ).toHaveCount(1);
  await expect(cppOption).toHaveAttribute('aria-pressed', 'true');
  await expect(languageSection.getByRole('button', { name: '添加语言', exact: true })).toHaveCount(
    1,
  );
  await expect(languageSection.getByRole('button', { name: '当前语言操作' })).toHaveCount(0);
  await languageSection.getByRole('button', { name: '添加语言', exact: true }).click();
  await expect(page.getByRole('option')).toHaveCount(3);
  await page.getByRole('option', { name: 'C', exact: true }).click();
  await page.getByRole('button', { name: '添加 1 门' }).click();
  await expect(cOption).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('textbox', { name: 'C 起始代码', exact: true }).fill(c.starterCode);
  await expect
    .poll(() => state.problem.allowedLanguages.map((item) => item.id))
    .toEqual(['cpp', 'c']);
  await expect(
    page.getByRole('status').filter({ hasText: /^已保存 \d{1,2}:\d{2}$/ }),
  ).toBeVisible();
  await expect(cOption).toHaveAccessibleDescription('可作答');
  const readiness = cOption.getByText('可作答', { exact: true });
  expect(await readiness.evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
  await expect(
    languageSection.getByRole('list', { name: '本题语言' }).getByText('可作答'),
  ).toHaveCount(2);
  await expect(page.getByText('推导', { exact: true })).toBeVisible();
  const compare = languageSection.getByRole('button', { name: '对比限制' });
  await compare.press('Enter');
  const limits = page.getByRole('dialog', { name: '各语言运行限制' });
  await expect(limits.getByRole('listitem')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(compare).toBeFocused();
  const languageActions = languageSection.getByRole('button', { name: '当前语言操作' });
  await languageActions.press('Enter');
  await page.getByRole('menuitem', { name: '移除 C', exact: true }).press('Enter');
  const remove = page.getByRole('dialog', { name: '移除这门语言？' });
  await remove.getByRole('button', { name: '取消', exact: true }).click();
  await expect(remove).toBeHidden();
  await expect(languageActions).toBeFocused();
  await expect(languageSection.getByRole('textbox', { name: 'C 起始代码' })).toHaveText(
    c.starterCode,
  );

  await cppOption.click();
  const cppEditor = page.getByRole('textbox', { name: 'C++ 起始代码', exact: true });
  const modifier = await page.evaluate(() => (/Mac/.test(navigator.platform) ? 'Meta' : 'Control'));
  await cppEditor.press(`${modifier}+z`);
  await expect(cppEditor).toHaveText(cpp.starterCode);
  await cOption.click();
  await expect(page.getByRole('textbox', { name: 'C 起始代码', exact: true })).toHaveText(
    c.starterCode,
  );

  await page.goto(`/admin/problems/${problemId}?panel=calibration`);
  await page.getByRole('button', { name: '单独设置 C', exact: true }).click();
  await page.getByRole('button', { name: '用标程标定' }).click();
  const calibration = page.getByRole('region', { name: '运行限制', exact: true });
  const referenceEditor = calibration.getByRole('textbox', {
    name: 'C 参考程序编辑器',
    exact: true,
  });
  const expandReference = calibration.getByRole('button', { name: '放大编辑' });
  await expandReference.click();
  const referenceModal = page.getByRole('dialog', { name: 'C 参考程序编辑器', exact: true });
  await referenceModal
    .getByRole('textbox', { name: 'C 参考程序编辑器', exact: true })
    .fill(c.starterCode);
  await page.keyboard.press('Escape');
  await expect(referenceModal).toBeHidden();
  await expect(calibration).toBeVisible();
  await expect(expandReference).toBeFocused();
  await expect(referenceEditor).toHaveText(c.starterCode);
  state.ready = ['c'];
  await page.getByRole('button', { name: '运行参考程序标定', exact: true }).click();
  await expect.poll(() => state.calibration).toMatchObject({ languageId: 'c', kind: 'OVERRIDE' });
  await expect(calibration.getByRole('status').filter({ hasText: '标定已生效' })).toBeVisible();
  await page.getByRole('button', { name: /公开检查$/ }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('panel') === 'publish');
  await expect(
    page.getByRole('list', { name: '各语言检查' }).getByText('C · 可作答', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '公开题目', exact: true }).click();
  await expect.poll(() => state.problem.visibility).toBe('PUBLIC');
  const receipt = page.getByRole('status').filter({ hasText: '题目已公开，可在题库查看。' });
  await expect(receipt).toBeVisible();
  await expect(page.getByRole('link', { name: '查看已公开题面' })).toHaveAttribute(
    'href',
    '/problems/multi-sum',
  );
  await expect(page.getByRole('dialog')).toBeHidden();
  await languages.click();
  await expect(receipt).toBeHidden();
  await cOption.click();
  const updatedStarter = c.starterCode + ' // published edit';
  const starterEditor = page.getByRole('textbox', { name: 'C 起始代码', exact: true });
  await starterEditor.press('End');
  await page.keyboard.insertText(' // published edit');
  await expect(starterEditor).toHaveText(updatedStarter);
  await basics.click();
  await expect(languageSection).toBeHidden();
  const title = page.getByRole('textbox', { name: '题目标题', exact: true });
  await title.fill('同题多语言求和 · 已编辑');
  await expect(
    page.getByRole('button', { name: '保存题面和语言并生效', exact: true }),
  ).toBeEnabled();
  await languages.click();
  await expect(title).toBeHidden();
  await expect(starterEditor).toBeFocused();
  await expect(starterEditor).toHaveText(updatedStarter);
  await starterEditor.press(`${modifier}+z`);
  await expect(starterEditor).toHaveText(c.starterCode);
  await starterEditor.press(modifier === 'Meta' ? 'Meta+Shift+z' : 'Control+y');
  await expect(starterEditor).toHaveText(updatedStarter);
  expect(state.problem.title).toBe('同题多语言求和');
  expect(state.problem.allowedLanguages.find((item) => item.id === 'c')?.starterCode).toBe(
    c.starterCode,
  );
  await starterEditor.press('Control+s');
  await expect.poll(() => state.problem.title).toBe('同题多语言求和 · 已编辑');
  await expect
    .poll(() => state.problem.allowedLanguages.find((item) => item.id === 'c')?.starterCode)
    .toBe(updatedStarter);

  await expect(receipt).toBeHidden();
  await languageSection.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/cherry-multilang-admin-dark.png' });
  await page.getByRole('button', { name: /^切换到/ }).click();

  // 主题切换不能让编辑器与控件分别经过低对比度的中间色。
  expect(
    await languageSection.evaluate((section) =>
      section
        .getAnimations({ subtree: true })
        .flatMap((animation) =>
          animation instanceof CSSTransition && animation.transitionProperty.endsWith('color')
            ? [animation.transitionProperty]
            : [],
        ),
    ),
  ).toEqual([]);
  await page.screenshot({ path: '/tmp/cherry-multilang-admin-light.png' });
  await expect(page.locator('html')).not.toHaveClass(/theme-switching/);
  await page.setViewportSize({ width: 320, height: 720 });
  await languageSection.scrollIntoViewIfNeeded();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await cppOption.press('Enter');
  await expect(cppEditor).toBeVisible();
  await cOption.press('Space');
  await expect(starterEditor).toBeVisible();
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await expect(languageActions).toBeInViewport();
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled();
  await starterEditor.fill(updatedStarter + ' // more');
  const saveLanguage = page.getByRole('button', { name: '保存语言并生效', exact: true });
  await expect(saveLanguage).toHaveCount(1);
  await expect(saveLanguage).toBeInViewport();
  await saveLanguage.click();
  await expect
    .poll(() => state.problem.allowedLanguages.find((item) => item.id === 'c')?.starterCode)
    .toBe(updatedStarter + ' // more');
  await page.screenshot({ path: '/tmp/cherry-multilang-admin-320-forced.png' });
});

test('admin code keeps the active line in view when returning from the expanded editor', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  const starterCode = '// line\n'.repeat(119) + 'int lastLine;';
  state.problem = { ...state.problem, allowedLanguages: [{ ...cpp, starterCode }] };
  await page.goto('/admin/problems/' + problemId);
  await stageButton(page, '程序').click();

  const inline = page.getByRole('region', { name: '起始代码', exact: true });
  const expand = inline.getByRole('button', { name: '放大编辑' });
  const wrap = inline.getByRole('button', { name: '自动换行' });
  await expect(wrap).toHaveAttribute('aria-pressed', 'true');
  await wrap.click();
  await expand.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'C++ 起始代码' });
  await expect(dialog.getByRole('button', { name: '自动换行' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await dialog.getByRole('textbox').press('ControlOrMeta+End');
  await expect(dialog.getByText('120', { exact: true })).toBeInViewport();
  await dialog.getByRole('button', { name: '关闭编辑器' }).click();
  await expect(expand).toBeFocused();
  await expect(expand).toBeInViewport();
  await expect(wrap).toHaveAttribute('aria-pressed', 'false');
  await expect(inline.getByText('120', { exact: true })).toBeInViewport();
  await expect(inline.getByText('1', { exact: true })).not.toBeInViewport();
});

test('a narrow published workbench distinguishes pending languages and saves the two edits together', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem = {
    ...state.problem,
    visibility: 'PUBLIC',
    publishedAt: time,
    allowedLanguages: [cpp, c],
  };
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/admin/problems/${problemId}`);
  await page.getByRole('textbox', { name: '题目标题', exact: true }).fill('求和修订');
  await stageButton(page, '程序').click();
  await page.getByRole('button', { name: '添加语言', exact: true }).click();
  await page.getByRole('option', { name: 'Java 21', exact: true }).click();
  await page.getByRole('button', { name: '添加 1 门' }).click();
  const javaOption = page.getByRole('button', { name: '编辑 Java 21', exact: true });
  await expect(javaOption).toHaveAccessibleDescription('待新增');
  const pending = page.getByText('已保存 2 门 · 待新增 1 门');
  await expect(pending).toBeVisible();
  await expect(page.getByText(/请用顶栏「保存题面和语言并生效」/)).toBeVisible();
  expect(state.problem.allowedLanguages).toHaveLength(2);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: '保存题面和语言并生效', exact: true }).click();
  await expect(pending).toBeHidden();
  await expect(javaOption).toHaveAccessibleDescription('待检查');
  expect(state.problem.title).toBe('求和修订');
  expect(state.problem.allowedLanguages.map((item) => item.id)).toEqual(['cpp', 'c', 'java']);
});

test('admin searches configured and available languages without pushing code out of view', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  const longName = 'CompilerWithAVeryLongNameAndVersionNumberForPortableToolchains';
  const extra = Array.from({ length: 48 }, (_, i) => ({
    ...cpp,
    id: 'tool-' + i,
    displayName: i === 9 ? longName : '语言 ' + i,
  }));
  state.problem = {
    ...state.problem,
    visibility: 'PUBLIC',
    publishedAt: time,
    allowedLanguages: [cpp, c, ...extra.slice(0, 10)],
  };
  await page.route('**/api/admin/languages', (route) =>
    success(route, {
      items: [cpp, c, ...extra].map(({ id, displayName }) => ({
        id,
        displayName,
        solutionPrefix: '\n',
        updatedAt: time,
      })),
    }),
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/admin/problems/${problemId}?panel=languages`);
  const section = page.getByRole('region', { name: '题目语言配置', exact: true });
  const switcher = section.getByRole('button', { name: /^本题语言 / });
  const add = section.getByRole('button', { name: '添加语言', exact: true });
  await expect(add).toBeVisible();
  await expect(section.getByRole('textbox', { name: 'C++ 起始代码' })).toBeInViewport();
  await switcher.press('Enter');
  const search = page.getByRole('searchbox', { name: '搜索本题语言' });
  await expect(search).toBeFocused();
  await search.fill('tool-47');
  await expect(page.getByText('没有匹配的语言')).toBeVisible();
  await search.fill('tool-9');
  await expect(page.getByRole('option')).toHaveCount(1);
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(section.getByRole('textbox', { name: longName + ' 起始代码' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 520 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await add.click();
  const available = page.getByRole('searchbox', { name: '搜索可添加语言' });
  const last = page.getByRole('option', { name: '语言 47' });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(available).toBeInViewport();
  await available.press('Escape');
  await expect(add).toBeFocused();
  await expect(switcher).toContainText(longName);
  await add.click();
  await available.fill('语言 47');
  await last.click();
  await available.fill('语言 14');
  await page.getByRole('option', { name: '语言 14', exact: true }).click();
  await page.getByRole('button', { name: '添加 2 门' }).click();
  await expect(section.getByRole('textbox', { name: '语言 47 起始代码' })).toBeVisible();
  await expect(section.getByText('已保存 12 门 · 待新增 2 门')).toBeVisible();
  expect(state.problem.allowedLanguages).toHaveLength(12);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
});

test('a large catalog keeps small configurations visible and isolates issues across 32 languages', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  const extras = Array.from({ length: 48 }, (_, i) => ({
    ...cpp,
    id: 'lang-' + i,
    displayName: '语言 ' + i,
  }));
  const catalog = [cpp, c, ...extras].map((item) => ({
    ...item,
    solutionPrefix: '\n',
    judgeTemplate: item.id === 'c' ? null : 'int main() {}',
  }));
  await page.route('**/api/admin/languages', (route) =>
    success(route, {
      items: catalog.map(({ id, displayName, solutionPrefix }) => ({
        id,
        displayName,
        solutionPrefix,
        updatedAt: time,
      })),
    }),
  );
  state.problem = {
    ...state.problem,
    codeMode: 'CORE',
    visibility: 'PUBLIC',
    publishedAt: time,
    allowedLanguages: catalog.slice(0, 3),
  };
  state.ready = catalog
    .slice(0, 32)
    .map(({ id }) => id)
    .filter((id) => !['c', 'lang-0', 'lang-22'].includes(id));
  await page.goto(`/admin/problems/${problemId}?panel=languages`);
  const section = page.getByRole('region', { name: '题目语言配置' });
  await expect(section.getByRole('button', { name: '添加语言', exact: true })).toBeVisible();
  await expect(
    section.getByRole('button', { name: '编辑 C', exact: true }),
  ).toHaveAccessibleDescription('缺驱动');
  await expect(
    section.getByRole('button', { name: '编辑 语言 0', exact: true }),
  ).toHaveAccessibleDescription('待检查');
  state.problem = { ...state.problem, allowedLanguages: catalog.slice(0, 32) };
  await page.setViewportSize({ width: 320, height: 530 });
  await page.reload();
  await expect(section.getByText('已配置 32 门 · 可作答 29 门')).toBeVisible();
  await expect(section.getByText('已达 32 门上限')).toBeVisible();
  await expect(section.getByRole('button', { name: '添加语言', exact: true })).toHaveCount(0);
  await section.getByRole('button', { name: '对比限制' }).click();
  const comparison = page.getByRole('dialog', { name: '各语言运行限制' });
  await comparison.getByRole('searchbox', { name: '搜索对比语言' }).fill('lang-29');
  const rows = comparison.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await expect(rows.last()).toContainText('语言 29');
  await page.keyboard.press('Escape');
  const issues = section.getByRole('button', { name: '3 门待处理' });
  await issues.press('Enter');
  await expect(page.getByRole('option')).toHaveCount(3);
  const target = page.getByRole('option', { name: /语言 22/ });
  await expect(target).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(issues).toBeFocused();
  await expect(section.getByRole('textbox', { name: 'C++ 驱动代码' })).toBeInViewport();
  await issues.click();
  await target.click();
  await expect(section.getByRole('textbox', { name: '语言 22 驱动代码' })).toBeVisible();
  await section.getByRole('button', { name: /^本题语言 / }).click();
  const search = page.getByRole('searchbox', { name: '搜索本题语言' });
  await search.fill('缺驱动');
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.getByRole('option').click();
  await section.getByRole('button', { name: '填入骨架' }).click();
  await expect(issues).toBeVisible();
  await issues.click();
  await expect(page.getByRole('option')).toHaveCount(3);
  await expect(target).toContainText('待检查');
  expect(state.problem.allowedLanguages[1]?.judgeTemplate).toBeNull();
});

test('CORE keeps unselected language gaps visible and can undo a pending removal', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem = {
    ...state.problem,
    codeMode: 'CORE',
    visibility: 'PUBLIC',
    publishedAt: time,
    allowedLanguages: [
      { ...cpp, judgeTemplate: 'int main() {}', solutionPrefix: '\n' },
      { ...c, solutionPrefix: '\n' },
    ],
  };
  await page.goto(`/admin/problems/${problemId}`);
  await stageButton(page, '程序').click();
  const section = page.getByRole('region', { name: '题目语言配置', exact: true });
  const editCpp = section.getByRole('button', { name: '编辑 C++', exact: true });
  const editC = section.getByRole('button', { name: '编辑 C', exact: true });
  await expect(editCpp).toHaveAccessibleDescription('可作答');
  await expect(editC).toHaveAccessibleDescription('缺驱动');
  await expect(section.getByText('缺驱动', { exact: true })).toHaveCount(1);
  await editC.click();
  await section.getByRole('button', { name: '填入骨架' }).click();
  await expect(editC).toHaveAccessibleDescription('仅有骨架 · 未保存');
  await editCpp.click();
  await section.getByRole('button', { name: '当前语言操作' }).click();
  await page.getByRole('menuitem', { name: '移除 C++', exact: true }).click();
  await page.getByRole('button', { name: '移除语言', exact: true }).click();
  await section.getByRole('button', { name: '添加或恢复语言' }).click();
  const restore = page.getByRole('option', { name: /C\+\+/ });
  await expect(restore).toContainText('待移除');
  await restore.click();
  await page.getByRole('button', { name: '添加 1 门' }).click();
  await expect(section.getByRole('textbox', { name: 'C++ 驱动代码' })).toHaveText('int main() {}');
  await expect(editC).toHaveAccessibleDescription('仅有骨架 · 未保存');
  await expect(section.getByRole('button', { name: /^编辑 / }).first()).toHaveAccessibleName(
    '编辑 C++',
  );
  expect(state.problem.allowedLanguages[1]?.judgeTemplate).toBeNull();
});

test('returning during a language save keeps typing and saves the final code exactly once', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  let resume = () => {};
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const writes: number[] = [];
  await page.route('**/api/admin/problems/' + problemId + '/languages', async (route) => {
    const body = route.request().postDataJSON() as { rowVersion: number };
    writes.push(body.rowVersion);
    if (writes.length === 1) await pending;
    await route.fallback();
  });
  await page.route('**/api/admin/problems?**', (route) =>
    route.fulfill({
      headers: { 'X-Request-Id': requestId },
      json: {
        data: { items: [{ ...state.problem, hasTestData: true }] },
        meta: {
          requestId,
          pagination: { kind: 'page', page: 1, size: 20, totalElements: 1, totalPages: 1 },
        },
      },
    }),
  );
  await page.goto('/admin/problems/' + problemId);
  await stageButton(page, '程序').click();
  const editor = page.getByRole('textbox', { name: 'C++ 起始代码', exact: true });
  await editor.fill('int main() {}');
  await editor.press('ControlOrMeta+s');
  await expect.poll(() => writes).toEqual([0]);
  const finalCode = 'int main() { return 1; }';
  await editor.fill(finalCode);
  await page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题目', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  resume();
  await expect(page.getByRole('link', { name: state.problem.title, exact: true })).toBeVisible();
  expect(writes).toEqual([0, 1]);
  expect(state.problem.allowedLanguages[0]?.starterCode).toBe(finalCode);
});

test('standard programs stay private, save one language at a time and reload in calibration', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem.allowedLanguages = [cpp, c];
  const cppSource = 'int main() { return 42; }';
  const cSource = 'int main(void) { return 13; }';
  const other = { languageId: 'java', referenceSource: 'class Main {}' };
  const initial = {
    rowVersion: 0,
    references: [
      { languageId: 'cpp', referenceSource: 'int main() {}' },
      { languageId: 'c', referenceSource: null },
      other,
    ],
    authoring: { generatorSource: 'generator' },
    limitHints: [{ languageId: 'cpp', cpuNs: 1000000000 }],
  };
  let current = initial;
  const writes: (typeof initial)[] = [];
  let reads = 0;
  await page.route('**/api/admin/problems/' + problemId + '/package/materials', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as typeof initial;
      writes.push(body);
      state.problem.rowVersion += 1;
      current = { ...body, rowVersion: state.problem.rowVersion };
    } else reads += 1;
    await success(route, current);
  });
  await page.goto('/admin/problems/' + problemId + '?panel=languages');
  const tab = page.getByRole('tab', { name: '标准程序', exact: true });
  await expect(tab).toBeVisible();
  expect(reads).toBe(0);
  await tab.press('Enter');
  const cppEditor = page.getByRole('textbox', { name: 'C++ 标准程序', exact: true });
  const cEditor = page.getByRole('textbox', { name: 'C 标准程序', exact: true });
  await expect(cppEditor).toHaveText('int main() {}');
  await cppEditor.fill(cppSource);
  await page.getByRole('button', { name: '编辑 C', exact: true }).click();
  await cEditor.fill(cSource);
  await page.getByRole('button', { name: '编辑 C++', exact: true }).click();
  await expect(cppEditor).toHaveText(cppSource);
  expect(writes).toEqual([]);
  await cppEditor.press('ControlOrMeta+s');
  await expect(page.getByText('标程已保存', { exact: true })).toBeVisible();
  expect(writes).toEqual([
    {
      ...initial,
      references: [
        { languageId: 'cpp', referenceSource: cppSource },
        { languageId: 'c', referenceSource: null },
        other,
      ],
    },
  ]);
  await page
    .getByRole('navigation', { name: '面包屑' })
    .getByRole('link', { name: '题目', exact: true })
    .click();
  const leave = page.getByRole('dialog', { name: '离开前确认未提交内容' });
  await expect(leave).toContainText('标准程序尚未保存');
  await leave.getByRole('button', { name: '留在工作台' }).click();
  await page.getByRole('button', { name: '编辑 C', exact: true }).click();
  await expect(cEditor).toHaveText(cSource);
  await page.getByRole('button', { name: '保存标程', exact: true }).click();
  await expect(page.getByText('标程已保存', { exact: true })).toBeVisible();
  expect(writes[1]).toEqual({
    ...initial,
    rowVersion: 1,
    references: [
      { languageId: 'cpp', referenceSource: cppSource },
      { languageId: 'c', referenceSource: cSource },
      other,
    ],
  });
  await page.getByRole('button', { name: '调整限制', exact: true }).click();
  await page.getByRole('button', { name: '用标程标定' }).click();
  await page.getByRole('button', { name: '载入已保存标程', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'C 参考程序编辑器', exact: true })).toHaveText(
    cSource,
  );
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(storage).not.toContain(cppSource);
  expect(storage).not.toContain(cSource);
});

test('a saved standard program can populate answers and calibration without overwriting draft code', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem.allowedLanguages = [cpp, c];
  const source = 'int main(void) { return 23; }';
  const local = 'int main(void) { return 8; }';
  await page.route('**/api/admin/problems/' + problemId + '/package/materials', (route) =>
    success(route, {
      rowVersion: 0,
      references: [
        { languageId: 'cpp', referenceSource: null },
        { languageId: 'c', referenceSource: source },
      ],
      authoring: null,
      limitHints: [],
    }),
  );
  await page.goto('/admin/problems/' + problemId + '?panel=languages');
  await page.getByRole('button', { name: '编辑 C', exact: true }).click();
  await page.getByRole('tab', { name: '标准程序' }).click();
  const generate = page.getByRole('button', { name: '生成答案', exact: true });
  const calibrate = page.getByRole('button', { name: '用于标定', exact: true });
  await generate.click();
  const program = page.getByRole('textbox', { name: 'C 生成答案的标程', exact: true });
  await expect(program).toHaveText(source);
  await program.fill(local);
  const back = page.getByRole('button', { name: '返回程序', exact: true });
  await back.click();
  await generate.click();
  const confirm = page.getByRole('dialog', { name: '替换生成答案的标程草稿？' });
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(program).toBeHidden();
  await generate.click();
  await confirm.getByRole('button', { name: '替换代码' }).click();
  await expect(program).toHaveText(source);
  await back.click();
  await calibrate.click();
  await expect(page.getByRole('textbox', { name: 'C 参考程序编辑器', exact: true })).toHaveText(
    source,
  );
  await stageButton(page, '程序').click();
  await page.getByRole('textbox', { name: 'C 标准程序', exact: true }).fill(local);
  await expect(generate).toBeHidden();
  await expect(calibrate).toBeHidden();
  expect(state.calibration.kind).toBe('');
});

test('standard programs and package materials share saved code and lock each other while dirty', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  const source = 'int main() { return 24; }';
  let references = [{ languageId: 'cpp', referenceSource: cpp.starterCode }];
  await page.route('**/api/admin/problems/' + problemId + '/authoring/jobs*', (route) =>
    success(route, { items: [], capabilities: { build: false, ai: false } }),
  );
  await page.route('**/api/admin/problems/' + problemId + '/package/materials', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as {
        references: typeof references;
        rowVersion: number;
      };
      expect(body.rowVersion).toBe(state.problem.rowVersion);
      references = body.references;
      state.problem.rowVersion += 1;
    }
    await success(route, {
      rowVersion: state.problem.rowVersion,
      references,
      authoring: null,
      limitHints: [],
    });
  });
  await page.goto('/admin/problems/' + problemId + '?panel=languages');
  await page.getByRole('tab', { name: '标准程序' }).click();
  const editor = page.getByRole('textbox', { name: 'C++ 标准程序', exact: true });
  const materials = page.getByRole('button', { name: /^出题材料/ });
  const dialog = page.getByRole('dialog', { name: '自动出题' });
  const back = dialog.getByRole('button', { name: '返回题目' });
  const program = dialog.getByRole('textbox', { name: /标准解答/ });
  await expect(page.getByRole('button', { name: '生成答案', exact: true })).toBeDisabled();
  await expect(page.getByText('生成服务暂不可用', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '用于标定', exact: true })).toBeEnabled();
  await editor.fill(source);
  await materials.click();
  await expect(dialog.getByText(/先在程序区保存或放弃标程/)).toBeVisible();
  await expect(program).toHaveText(cpp.starterCode);
  await back.click();
  await expect(editor).toHaveText(source);
  await page.getByRole('button', { name: '保存标程', exact: true }).click();
  await expect(page.getByText('标程已保存', { exact: true })).toBeVisible();
  await materials.click();
  await expect(program).toHaveText(source);
  await program.fill(cpp.starterCode);
  await back.click();
  await expect(page.getByText(/出题材料有未保存的修改/)).toBeVisible();
  await expect(editor).toHaveText(source);
  await materials.click();
  await dialog.getByRole('button', { name: '保存材料' }).click();
  await expect(dialog.getByText('出题材料已保存。')).toBeVisible();
  await back.click();
  await expect(editor).toHaveText(cpp.starterCode);
  await expect(page.getByText(/出题材料有未保存的修改/)).toBeHidden();
});

test('conflicting standard programs keep the local draft until discard and require confirmation to clear', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  const local = 'int main() { return 17; }';
  const remote = 'int main() { return 8; }';
  let referenceSource: string | null = cpp.starterCode;
  const writes: (string | null)[] = [];
  await page.route('**/api/admin/problems/' + problemId + '/package/materials', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as {
        references: [{ referenceSource: string | null }];
        rowVersion: number;
      };
      writes.push(body.references[0].referenceSource);
      state.problem.rowVersion += 1;
      if (body.rowVersion === 0) {
        referenceSource = remote;
        return route.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          headers: { 'X-Request-Id': requestId },
          json: {
            type: 'about:blank',
            title: '题目已更新',
            status: 409,
            code: 'ROW_VERSION_CONFLICT',
            meta: { requestId },
          },
        });
      }
      referenceSource = body.references[0].referenceSource;
    }
    await success(route, {
      rowVersion: state.problem.rowVersion,
      references: [{ languageId: 'cpp', referenceSource }],
      authoring: null,
      limitHints: [],
    });
  });
  await page.goto('/admin/problems/' + problemId + '?panel=languages');
  await page.getByRole('tab', { name: '标准程序' }).click();
  const editor = page.getByRole('textbox', { name: 'C++ 标准程序', exact: true });
  const save = page.getByRole('button', { name: '保存标程', exact: true });
  await editor.fill(local);
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: '已在其他位置修改' })).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(editor).toHaveText(local);
  await page.getByRole('button', { name: '载入最新标程' }).click();
  await page
    .getByRole('dialog', { name: '放弃标程修改？' })
    .getByRole('button', { name: '放弃修改' })
    .click();
  await expect(editor).toHaveText(remote);
  await editor.fill('');
  await page.getByRole('button', { name: '清除标程', exact: true }).click();
  const clear = page.getByRole('dialog', { name: '清除已保存的标程？' });
  await expect(clear).toBeVisible();
  expect(writes).toEqual([local]);
  await clear.getByRole('button', { name: '清除标程', exact: true }).click();
  await expect(page.getByText('尚无标程', { exact: true })).toBeVisible();
  expect(writes).toEqual([local, null]);
});

test('a background language autosave can be retried from the basic fields without losing code', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  await page.route(
    '**/api/admin/problems/' + problemId + '/languages',
    (route) => route.abort('failed'),
    { times: 1 },
  );
  await page.goto('/admin/problems/' + problemId);
  await stageButton(page, '程序').click();
  const editor = page.getByRole('textbox', { name: 'C++ 起始代码', exact: true });
  const starter = cpp.starterCode + ' // unsaved edit';
  await editor.fill(starter);
  await stageButton(page, '题面').click();
  await expect(editor).toBeHidden();
  const failed = page.getByRole('button', { name: '保存失败', exact: true });
  await failed.click();
  const alert = page.getByRole('alert').filter({ hasText: '语言配置保存失败' });
  await expect(alert).toBeFocused();
  expect(state.problem.allowedLanguages[0]?.starterCode).toBe(cpp.starterCode);
  await alert.getByRole('button', { name: '重试保存语言' }).click();
  await expect(failed).toBeHidden();
  await expect.poll(() => state.problem.allowedLanguages[0]?.starterCode).toBe(starter);
  await stageButton(page, '程序').click();
  await expect(editor).toHaveText(starter);
});

test('published workbench reports partial saves and retries just the language draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const state = await backend(page, 'ADMIN');
  state.problem = { ...state.problem, visibility: 'PUBLIC', publishedAt: time };
  const endpoint = `/api/admin/problems/${problemId}`;
  const titleWrites: number[] = [];
  const languageWrites: number[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && new URL(request.url()).pathname === endpoint) {
      const body = request.postDataJSON() as { rowVersion: number };
      titleWrites.push(body.rowVersion);
    }
  });
  await page.route(`**${endpoint}/languages`, (route) => {
    const body = route.request().postDataJSON() as { rowVersion: number };
    languageWrites.push(body.rowVersion);
    if (languageWrites.length > 1) return route.fallback();
    return route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      headers: { 'X-Request-Id': requestId },
      json: {
        type: 'about:blank',
        title: '服务不可用',
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
        meta: { requestId },
      },
    });
  });

  await page.goto(`/admin/problems/${problemId}`);
  const title = '同题多语言求和 · 题面更新';
  const starter = 'int main() { return 1; }';
  const editor = page.getByRole('textbox', { name: 'C++ 起始代码', exact: true });
  await page.getByRole('textbox', { name: '题目标题', exact: true }).fill(title);
  await stageButton(page, '程序').click();
  await editor.fill(starter);
  await stageButton(page, '题面').click();
  await page.getByRole('button', { name: '保存题面和语言并生效', exact: true }).click();

  const failure = page.getByRole('alert').filter({ hasText: '题面已保存并生效，语言配置保存失败' });
  await expect(failure).toBeVisible();
  expect(await failure.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
    1,
  );
  await stageButton(page, '程序').click();
  await expect(editor).toHaveText(starter);
  const published = await page.evaluate(async () => {
    const response = await fetch('/api/problems/multi-sum');
    const payload = (await response.json()) as { data: AdminProblem };
    return payload.data;
  });
  expect(published.title).toBe(title);
  expect(state.problem.allowedLanguages[0]?.starterCode).toBe(cpp.starterCode);
  expect(titleWrites).toEqual([0]);
  expect(languageWrites).toEqual([1]);

  await failure.getByRole('button', { name: '重试保存语言' }).click();
  await expect(failure).toBeHidden();
  await expect(
    page.getByRole('status').filter({ hasText: /^已保存 \d{1,2}:\d{2}$/ }),
  ).toBeVisible();
  expect(state.problem.allowedLanguages[0]?.starterCode).toBe(starter);
  expect(titleWrites).toEqual([0]);
  expect(languageWrites).toEqual([1, 1]);
});

for (const visibility of ['PRIVATE', 'PUBLIC'] as const) {
  test(`${visibility} language conflict preserves later edits and requires a version check before saving`, async ({
    page,
  }) => {
    const published = visibility === 'PUBLIC';
    await page.setViewportSize({ width: published ? 640 : 320, height: 760 });
    const state = await backend(page, 'ADMIN');
    state.problem = { ...state.problem, visibility, publishedAt: published ? time : null };
    const writes: number[] = [];
    await page.route(`**/api/admin/problems/${problemId}/languages`, (route) => {
      const body = route.request().postDataJSON() as { rowVersion: number };
      writes.push(body.rowVersion);
      if (writes.length > 1) return route.fallback();
      state.problem = { ...state.problem, rowVersion: 2, hintMarkdown: '来自另一窗口的提示' };
      return route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        headers: { 'X-Request-Id': requestId },
        json: {
          type: 'about:blank',
          title: '题目已更新',
          status: 409,
          code: 'ROW_VERSION_CONFLICT',
          meta: { requestId },
        },
      });
    });
    await page.goto(`/admin/problems/${problemId}`);
    const title = page.getByRole('textbox', { name: '题目标题', exact: true });
    const editor = page.getByRole('textbox', { name: 'C++ 起始代码', exact: true });
    // 标题未填完时不自动保存，两份修改因此能稳定进入同一轮保存。
    await title.fill('');
    await stageButton(page, '程序').click();
    await editor.fill('int main() { return 1; }');
    await stageButton(page, '题面').click();
    await title.fill('更新题面');
    if (published) await page.getByRole('button', { name: '保存题面和语言并生效' }).click();
    const failure = page.getByRole('alert').filter({ hasText: '请核对最新版本' });
    await expect(failure).toContainText(/题面已保存(并生效)?，语言配置保存失败/);
    await expect(failure.getByRole('button', { name: '重试保存语言' })).toHaveCount(0);
    expect(state.problem.title).toBe('更新题面');
    expect(state.problem.allowedLanguages[0]?.starterCode).toBe(cpp.starterCode);
    if (published)
      await expect(page.getByRole('button', { name: '保存语言并生效' })).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+s');
    await stageButton(page, '程序').click();
    await expect(editor).toHaveText('int main() { return 1; }');
    const changed = 'int main() { return 2; }';
    await editor.fill(changed);
    await stageButton(page, '题面').click();
    const compare = failure.getByRole('button', { name: '对比修改' });
    await compare.click();
    const dialog = page.getByRole('dialog', { name: '核对最新版本' });
    await expect(dialog).toContainText('来自另一窗口的提示');
    await page.keyboard.press('Escape');
    await expect(compare).toBeFocused();
    expect(writes).toEqual([1]);
    await compare.click();
    await dialog.getByRole('button', { name: '同步最新版本' }).click();
    await expect(failure).toBeHidden();
    if (published) await page.getByRole('button', { name: '保存语言并生效' }).click();
    await expect.poll(() => state.problem.allowedLanguages[0]?.starterCode).toBe(changed);
    expect(writes).toEqual([1, 2]);
    expect(state.problem.hintMarkdown).toBe('来自另一窗口的提示');
  });
}

test('calibration isolates limit drafts and preserves a failed reference for retry', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem = { ...state.problem, allowedLanguages: [cpp, c] };
  await page.route(`**/api/admin/problems/${problemId}/limits`, async (route) => {
    await success(route, {
      languages: [
        { languageId: 'cpp', limitSource: 'BASE', cpuNs: 1_200_000_000 },
        { languageId: 'c', limitSource: 'DERIVED', cpuNs: 1_001_000_000 },
      ].map((limit) => ({
        ...limit,
        memoryBytes: 268435456,
        clockNs: null,
        calibrationId,
        cpuCapped: limit.languageId === 'c',
        memoryCapped: false,
        unavailableReason: null,
      })),
    });
  });
  const sent: unknown[] = [];
  let releaseFailure = () => {};
  const pendingFailure = new Promise<void>((resolve) => {
    releaseFailure = resolve;
  });
  await page.route(`**/api/admin/problems/${problemId}/calibration`, async (route) => {
    sent.push(route.request().postDataJSON());
    const failure = ['WA', 'PE', 'OLE'][sent.length - 1];
    const failed = !!failure;
    if (failed) await pendingFailure;
    await success(route, {
      id: calibrationId,
      problemId,
      languageId: 'c',
      kind: 'OVERRIDE',
      status: failed ? 'FAILED' : 'VALID',
      cpuNs: 1_001_000_000,
      memoryBytes: 268435456,
      clockNs: 4_000_000_000,
      testDataDigest: 'a'.repeat(64),
      benchmarkSummary: {
        sourceSha256: 'b'.repeat(64),
        verdict: failure ?? 'AC',
        maxCpuNs: failed ? null : 128_000_000,
        maxMemoryBytes: failed ? null : 18 * 1024 * 1024,
        maxClockNs: null,
      },
      errorMessage: failed ? `REFERENCE_${failure}` : null,
      createdAt: time,
      updatedAt: time,
      rowVersion: 0,
    });
  });

  await page.goto(`/admin/problems/${problemId}?panel=calibration`);
  const calibration = page.getByRole('region', { name: '运行限制', exact: true });
  const cpu = calibration.getByLabel('CPU 时间');
  const clock = calibration.getByLabel('墙钟时间');
  const rows = calibration.getByRole('list', { name: '各语言生效限制' });
  await expect(rows.getByText('基准', { exact: true })).toBeVisible();
  await expect(cpu).toHaveValue('1200');
  await expect(calibration.getByText(/CPU已截断至平台上限/)).toBeVisible();
  await cpu.fill('2500');
  const editC = calibration.getByRole('button', { name: '单独设置 C', exact: true });
  await editC.click();
  await expect(rows.getByText('推导')).toBeVisible();
  await expect(calibration.getByRole('button', { name: /覆盖语言$/ })).toContainText('C');
  await expect(cpu).toHaveValue('1001');
  await clock.fill('4000');
  await calibration.getByRole('button', { name: '返回基准' }).click();
  await expect(cpu).toHaveValue('2500');
  await choose(page, '基准语言', 'C');
  await expect(clock).toHaveValue('');
  await editC.click();
  await expect(clock).toHaveValue('4000');
  await expect(cpu).toHaveValue('1001');
  await calibration.getByRole('button', { name: '用标程标定' }).click();

  const reference = calibration.getByRole('textbox', { name: 'C 参考程序编辑器', exact: true });
  const run = calibration.getByRole('button', { name: '运行参考程序标定', exact: true });
  await reference.fill(c.starterCode);
  await run.click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(calibration.getByRole('button', { name: /覆盖语言$/ })).toBeDisabled();
  await expect(calibration.getByRole('button', { name: /返回基准$/ })).toBeDisabled();
  await expect(cpu).toBeDisabled();
  releaseFailure();
  await expect(calibration.getByRole('alert')).toContainText('参考代码判定为答案错误');
  const measurements = calibration.getByRole('table', { name: '本次标定实测' });
  await expect(measurements).toBeHidden();
  await expect(reference).toHaveText(c.starterCode);
  for (const label of ['格式错误', '超过输出限制']) {
    await run.click();
    await expect(calibration.getByRole('alert')).toContainText(`参考代码判定为${label}`);
    await expect(measurements).toBeHidden();
    await expect(reference).toHaveText(c.starterCode);
  }
  await run.click();
  await expect(calibration.getByRole('status').filter({ hasText: '标定已生效' })).toBeVisible();
  await expect(measurements).toContainText('128 ms');
  await expect(measurements).toContainText('18.0 MiB');
  await expect(measurements).not.toContainText('墙钟');
  await expect(reference).toHaveText('');
  await reference.fill('new reference');
  await expect(calibration.getByRole('status').filter({ hasText: '标定已生效' })).toHaveCount(0);
  expect(sent).toEqual(
    Array.from({ length: 4 }, () => ({
      languageId: 'c',
      kind: 'OVERRIDE',
      cpuNs: 1_001_000_000,
      memoryBytes: 268435456,
      clockNs: 4_000_000_000,
      referenceSource: c.starterCode,
    })),
  );
});

test('personal palette updates the live editor without losing the draft or its undo history', async ({
  page,
}) => {
  const state = await backend(page, 'USER');
  state.problem = { ...state.problem, visibility: 'PUBLIC', allowedLanguages: [cpp] };
  state.ready = ['cpp'];
  await page.goto('/problems/multi-sum');
  await replaceCode(page, 'C++', 'int keepDraft = 17;');
  const code = page.locator('.monaco-editor .view-lines');
  await expect(code).toContainText('int keepDraft = 17;');
  const background = page.locator('.monaco-editor .monaco-editor-background').first();
  const original = await background.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole('button', { name: '主题画板', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '主题画板' });
  await panel.getByRole('slider', { name: '底色' }).press('End');
  await expect(background).not.toHaveCSS('background-color', original);
  await panel.getByRole('button', { name: '保存' }).click();
  await expect(panel).toBeHidden();
  await expect(code).toContainText('int keepDraft = 17;');
  const editor = page.getByRole('textbox', { name: /^C\+\+ 代码编辑器/ });
  const modifier = await page.evaluate(() => (/Mac/.test(navigator.platform) ? 'Meta' : 'Control'));
  await editor.press(`${modifier}+z`);
  await expect(code).toContainText(cpp.starterCode);
});

test('@core language switching restores separate drafts and sends the selected language to run and submit', async ({
  page,
}) => {
  const state = await backend(page, 'USER');
  state.problem = { ...state.problem, visibility: 'PUBLIC', allowedLanguages: [cpp, c] };
  state.ready = ['cpp'];
  await page.goto('/problems/multi-sum');
  await page.getByRole('button', { name: /作答语言$/ }).click();
  await expect(page.getByRole('option', { name: 'C', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  state.ready = ['cpp', 'c'];
  await page.reload();
  await replaceCode(page, 'C++', 'int cppDraft = 11;');
  await choose(page, '作答语言', 'C');
  await replaceCode(page, 'C', 'int cDraft = 22;');
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect
    .poll(() => state.runs[0])
    .toMatchObject({ languageId: 'c', source: 'int cDraft = 22;' });
  await choose(page, '作答语言', 'C++');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('int cppDraft = 11;');
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect
    .poll(() => state.submissions[0])
    .toMatchObject({ languageId: 'cpp', source: 'int cppDraft = 11;' });
  await choose(page, '作答语言', 'C');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('int cDraft = 22;');
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expect(page.getByRole('button', { name: /作答语言$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /作答语言$/ })).toContainText('C');
  await expect(page.getByRole('button', { name: /作答语言$/ })).not.toContainText('C++');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('int cDraft = 22;');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await page.screenshot({ path: '/tmp/cherry-multilang-student-320.png' });
});

test('a full language list supports keyboard search and keeps long names inside the editor toolbar', async ({
  page,
}) => {
  const state = await backend(page, 'USER');
  const python = { ...pypy, displayName: 'Python 3' + '（长期支持版）'.repeat(8) };
  // 单题最多配置 32 门语言，最后一项使用 64 字符的显示名。
  const languages = [
    cpp,
    ...Array.from({ length: 30 }, (_, index) => ({
      ...c,
      id: 'lang-' + index,
      displayName: '语言 ' + index,
    })),
    python,
  ];
  state.problem = { ...state.problem, visibility: 'PUBLIC', allowedLanguages: languages };
  state.ready = languages.map(({ id }) => id);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/problems/multi-sum');
  await replaceCode(page, cpp.displayName, 'int keepDraft = 17;');
  const picker = page.getByRole('button', { name: /作答语言$/ });
  const search = page.getByRole('searchbox', { name: '搜索语言' });
  const toolbarWidth = () => picker.evaluate((button) => button.getBoundingClientRect().width);
  const width = await toolbarWidth();
  expect(width).toBeGreaterThanOrEqual(144);
  await expect(page.getByText('Main.cpp', { exact: true })).toHaveCount(0);
  await downloadCode(page, 'Main.cpp');

  await picker.press('Enter');
  await expect(search).toBeFocused();
  await expect(page.getByRole('option')).toHaveCount(32);
  await search.pressSequentially('PyPy');
  await expect(page.getByRole('option')).toHaveCount(1);
  await expect(page.getByRole('option')).toHaveAccessibleName(python.displayName);
  await search.press('Enter');
  await expect(picker).toContainText(python.displayName);
  await expect.poll(toolbarWidth).toBe(width);
  await expect(page.getByText('Main.py', { exact: true })).toHaveCount(0);
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('print');

  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expect(picker).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: '代码操作' })).toBeInViewport({ ratio: 1 });
  await picker.click();
  await expect(search).toBeFocused();
  const selected = page.getByRole('option', { selected: true });
  await expect(selected).toHaveAccessibleName(python.displayName);
  await expect(selected).toBeInViewport({ ratio: 0.9 });
  await search.fill('不存在');
  await expect(page.getByText('没有匹配的语言')).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await search.press('Escape');
  await expect(picker).toBeFocused();
  await expect(picker).toContainText(python.displayName);
  await choose(page, '作答语言', cpp.displayName);
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('int keepDraft = 17;');
  expect(state.runs).toHaveLength(0);
  expect(state.submissions).toHaveLength(0);
});

test('no ready language remains readable and a readiness outage is distinguishable and retryable', async ({
  page,
}) => {
  const state = await backend(page, 'USER');
  state.ready = [];
  await page.goto('/problems/multi-sum');
  await expect(page.getByText('暂时无法作答，正在自动检查', { exact: true })).toBeVisible();
  await expect(page.getByText('计算两数的和。')).toBeVisible();
  await expect(page.getByRole('separator', { name: '调整题目与代码的宽度' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '代码', exact: true })).toHaveCount(0);
  const statement = await page.getByRole('article').boundingBox();
  expect(statement?.width).toBeGreaterThan(800);
  await expect(page.getByRole('button', { name: '提交', exact: true })).toHaveCount(0);
  state.failReadiness = true;
  await page.getByRole('button', { name: '刷新可用语言' }).click();
  await expect(page.getByText('无法获取可用语言', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '重试可用语言' })).toBeVisible();
  state.failReadiness = false;
  state.ready = ['cpp'];
  await page.getByRole('button', { name: '重试可用语言' }).click();
  await expect(page.getByRole('button', { name: '提交', exact: true })).toBeEnabled();
  await expect(page.getByRole('separator', { name: '调整题目与代码的宽度' })).toBeVisible();
});

test('PyPy has Python syntax, independent drafts and selected-language run and submission', async ({
  page,
}) => {
  const state = await backend(page, 'USER');
  state.problem = { ...state.problem, visibility: 'PUBLIC', allowedLanguages: [cpp, c, pypy] };
  state.ready = ['cpp', 'c', 'pypy'];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/problems/multi-sum');
  await choose(page, '作答语言', pypy.displayName);
  await expect(page.locator('[data-slot="code-editor-host"][data-mode-id="python"]')).toBeVisible();
  const source = 'class Solution:\n    def add(self, a, b):\n        return a + b\n';
  await replaceCode(page, pypy.displayName, source);
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('class');
  await downloadCode(page, 'Main.py');
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect.poll(() => state.runs[0]).toMatchObject({ languageId: 'pypy', source });
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible();
  await choose(page, '作答语言', 'C++');
  await expect(page.locator('[data-slot="code-editor-host"][data-mode-id="cpp"]')).toBeVisible();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText(cpp.starterCode);
  await choose(page, '作答语言', pypy.displayName);
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('class');
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect.poll(() => state.submissions[0]).toMatchObject({ languageId: 'pypy', source });
  const keyword = page
    .locator('.monaco-editor .view-line')
    .first()
    .locator('span')
    .filter({ hasText: /^class$/ });
  await expect(keyword).toBeVisible();
  await page.screenshot({ path: '/tmp/cherry-pypy-student-dark.png' });
  await page.getByRole('button', { name: /^切换到/ }).click();
  const expectedKeywordColor = await editorKeywordColor(page);
  await expect(keyword).toHaveCSS('color', expectedKeywordColor);
  await page.screenshot({ path: '/tmp/cherry-pypy-student-light.png' });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expect(page.getByRole('button', { name: /作答语言$/ })).toContainText(pypy.displayName);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  const languageBox = await page.getByRole('button', { name: /作答语言$/ }).boundingBox();
  const codeBox = await page.locator('[data-slot="code-editor-host"]').boundingBox();
  if (!languageBox || !codeBox) throw new Error('Language selector or editor is not visible.');
  expect(languageBox.y + languageBox.height).toBeLessThanOrEqual(codeBox.y);
  const copyBox = await page.getByRole('button', { name: '复制代码', exact: true }).boundingBox();
  if (!copyBox) throw new Error('Copy button is not visible.');
  expect(languageBox.x + languageBox.width).toBeLessThanOrEqual(copyBox.x);
  const menuBox = await page.getByRole('button', { name: '代码操作', exact: true }).boundingBox();
  if (!menuBox) throw new Error('Code menu is not visible.');
  expect(copyBox.x + copyBox.width).toBeLessThanOrEqual(menuBox.x);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(320);
  await page.screenshot({ path: '/tmp/cherry-pypy-student-320-forced.png' });
});

test('PyPy remains editable with Python indentation on a touch screen', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 720 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await context.newPage();
    const state = await backend(page, 'USER');
    state.problem = { ...state.problem, visibility: 'PUBLIC', allowedLanguages: [cpp, pypy] };
    state.ready = ['cpp', 'pypy'];
    await page.goto('/problems/multi-sum');
    await page.getByRole('tab', { name: '代码', exact: true }).click();
    await choose(page, '作答语言', pypy.displayName);
    const editor = page.getByRole('textbox', {
      name: `${pypy.displayName} 代码编辑器`,
      exact: true,
    });
    await expect(page.locator('.cm-editor').filter({ has: editor })).toBeVisible();
    await expect(page.locator('.monaco-editor')).toHaveCount(0);
    await editor.fill('class Solution:');
    await editor.press('Enter');
    await page.keyboard.insertText('pass');
    await page.getByRole('button', { name: '运行', exact: true }).click();
    await expect
      .poll(() => state.runs[0])
      .toMatchObject({ languageId: 'pypy', source: 'class Solution:\n    pass' });
    await returnFromMobileRun(page);
    await expect(editor).toContainText('pass');
    await editor.focus();
    await editor.press('Tab');
    await expect(editor).not.toBeFocused();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await page.screenshot({ path: '/tmp/cherry-pypy-touch-320.png' });
  } finally {
    await context.close();
  }
});

test('Java syntax, drafts, file names and selected-language requests survive layout changes', async ({
  page,
}) => {
  const state = await backend(page, 'USER');
  state.problem = { ...state.problem, visibility: 'PUBLIC', allowedLanguages: [cpp, java] };
  state.ready = ['cpp', 'java'];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/problems/multi-sum');
  await choose(page, '作答语言', java.displayName);
  await expect(page.locator('[data-slot="code-editor-host"][data-mode-id="java"]')).toBeVisible();
  const source =
    'public class Main {\n    public static void main(String[] args) { System.out.println("中文结果"); }\n}\n';
  await replaceCode(page, java.displayName, source);
  const keyword = page
    .locator('.monaco-editor .view-line')
    .first()
    .locator('span')
    .filter({ hasText: /^public$/ })
    .first();
  await expect(keyword).toBeVisible();
  await downloadCode(page, 'Main.java');
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await expect.poll(() => state.runs[0]).toMatchObject({ languageId: 'java', source });
  await expect(page.getByText('样例全部通过', { exact: true })).toBeVisible();
  await choose(page, '作答语言', 'C++');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText(cpp.starterCode);
  await choose(page, '作答语言', java.displayName);
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('中文结果');
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect.poll(() => state.submissions[0]).toMatchObject({ languageId: 'java', source });
  await page.screenshot({ path: '/tmp/cherry-java-student-dark.png' });
  await page.getByRole('button', { name: /^切换到/ }).click();
  const expectedKeywordColor = await editorKeywordColor(page);
  await expect(keyword).toHaveCSS('color', expectedKeywordColor);
  await page.screenshot({ path: '/tmp/cherry-java-student-light.png' });
  await page.setViewportSize({ width: 640, height: 450 });
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expect(page.getByRole('button', { name: '运行', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await replaceCode(page, java.displayName, source + '// ' + '较长的中文代码说明'.repeat(40));
  await page.getByRole('textbox', { name: /^Java 21 代码编辑器/ }).press('Control+Home');
  await expect(page.getByRole('button', { name: /作答语言$/ })).toContainText(java.displayName);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: /作答语言$/ }).focus();
  await page.keyboard.press('Tab');
  await page.screenshot({ path: '/tmp/cherry-java-student-320-forced.png' });
});

test('Java uses the official grammar and four-space indentation on touch screens', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 720 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await context.newPage();
    const state = await backend(page, 'USER');
    state.problem = {
      ...state.problem,
      visibility: 'PUBLIC',
      codeMode: 'CORE',
      allowedLanguages: [java],
    };
    state.ready = ['java'];
    await page.goto('/problems/multi-sum');
    await page.getByRole('tab', { name: '代码', exact: true }).click();
    const editor = page.getByRole('textbox', {
      name: `${java.displayName} 代码编辑器`,
      exact: true,
    });
    await expect(page.locator('.cm-editor').filter({ has: editor })).toBeVisible();
    await expect(page.locator('.monaco-editor')).toHaveCount(0);
    await editor.fill('class Solution {');
    await editor.press('Enter');
    await page.keyboard.insertText('int value;');
    await downloadCode(page, 'Solution.java');
    await page.getByRole('button', { name: '运行', exact: true }).click();
    await expect
      .poll(() => state.runs[0])
      .toMatchObject({ languageId: 'java', source: 'class Solution {\n    int value;' });
    await returnFromMobileRun(page);
    await expect(editor).toContainText('int value;');
    await editor.focus();
    await editor.press('Tab');
    await expect(editor).not.toBeFocused();
    await page.screenshot({ path: '/tmp/cherry-java-touch-320.png' });
  } finally {
    await context.close();
  }
});

// Chromium serializes CSS as OKLCH, whereas Monaco renders sRGB hex values.
async function editorKeywordColor(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'light-dark(var(--color-violet-700),var(--color-violet-400))';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) throw new Error('No color conversion context');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    return 'rgb(' + Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)).join(', ') + ')';
  });
}

test('revoking an override confirms the current digest and calibration, then reloads effective limits', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem = { ...state.problem, allowedLanguages: [cpp, c] };
  const replacement = '6ca9b742-9db7-470f-a491-bfb97909f99e';
  let overrideId: string | undefined = calibrationId;
  await page.route(`**/api/admin/problems/${problemId}/limits`, (route) =>
    success(route, {
      languages: [cpp, c].map(({ id }) => ({
        languageId: id,
        limitSource: id === 'cpp' ? 'BASE' : overrideId ? 'OVERRIDE' : 'DERIVED',
        cpuNs: id === 'c' && overrideId ? 2_000_000_000 : 1_000_000_000,
        memoryBytes: 268435456,
        clockNs: null,
        calibrationId: id === 'c' && overrideId ? overrideId : calibrationId,
        cpuCapped: false,
        memoryCapped: false,
        unavailableReason: null,
      })),
    }),
  );
  const sent: string[] = [];
  await page.route(
    `**/api/admin/problems/${problemId}/calibration/overrides/c?*`,
    async (route) => {
      const req = route.request();
      expect(req.method()).toBe('DELETE');
      expect(req.headers()['x-csrf-token']).toBeTruthy();
      const params = new URL(req.url()).searchParams;
      expect(params.get('testDataDigest')).toBe('a'.repeat(64));
      sent.push(params.get('calibrationId') ?? '');
      if (sent.length === 1) {
        overrideId = replacement;
        return route.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          headers: { 'X-Request-Id': requestId },
          json: {
            type: 'about:blank',
            title: '覆盖标定已更新',
            status: 409,
            code: 'RESOURCE_STATE_CONFLICT',
            meta: { requestId },
          },
        });
      }
      overrideId = undefined;
      return route.fulfill({ status: 204, headers: { 'X-Request-Id': requestId } });
    },
  );
  await page.goto(`/admin/problems/${problemId}?panel=calibration`);
  await page.getByRole('button', { name: '单独设置 C', exact: true }).click();
  const cpu = page.getByLabel('CPU 时间');
  await expect(cpu).toHaveValue('2000');
  const revoke = page.getByRole('button', { name: '撤销 C 覆盖' });
  const dialog = page.getByRole('dialog', { name: '撤销 C 的覆盖' });
  const confirm = dialog.getByRole('button', { name: '撤销覆盖' });
  await revoke.click();
  await expect(dialog).toContainText('2000 ms · 256 MiB · 墙钟 自动');
  await dialog.getByRole('button', { name: '取消' }).click();
  expect(sent).toEqual([]);
  await revoke.click();
  await confirm.click();
  await expect(dialog).toContainText('数据或限制已变化');
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('button', { name: '取消' }).click();
  await revoke.click();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(revoke).toBeHidden();
  await expect(cpu).toHaveValue('1000');
  await expect(page.getByText('推导', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '已撤销 C 的覆盖' })).toContainText(
    '当前推导值 1000 ms · 256 MiB · 墙钟 自动',
  );
  await expect(page.getByRole('button', { name: '保存限制' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '公开检查', exact: true })).toBeEnabled();
  expect(sent).toEqual([calibrationId, replacement]);
});

test('@core ACM A+B saves a manual base offline, adds a language, overrides and publishes without code', async ({
  page,
}, testInfo) => {
  const state = await backend(page, 'ADMIN');
  state.problem = {
    ...state.problem,
    title: 'A + B',
    statementMarkdown: '计算 A + B。',
    allowedLanguages: [{ ...cpp, starterCode: '' }],
  };
  const writes: SetProblemLimitsRequest[] = [];
  const execution: string[] = [];
  let online = false;
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/(calibration|authoring\/jobs)$/.test(request.url()))
      execution.push(request.url());
  });
  await page.route('**/api/admin/problems/*/publish-check', (route) => {
    if (online) return route.fallback();
    return success(route, {
      ready: false,
      checks: [
        'CONTENT',
        'SAMPLES',
        'TEST_DATA',
        'LANGUAGE',
        'ONLINE_JUDGE_NODE',
        'CALIBRATION',
      ].map((code) => ({
        code,
        passed: code === 'CALIBRATION' ? !!writes.length : code !== 'ONLINE_JUDGE_NODE',
        message: code === 'ONLINE_JUDGE_NODE' ? '没有在线节点支持该语言。' : code,
      })),
    });
  });
  await page.route('**/api/admin/problems/*/limits', (route) => {
    if (route.request().method() === 'PUT') {
      expect(route.request().headers()['x-csrf-token']).toBeTruthy();
      writes.push(route.request().postDataJSON() as SetProblemLimitsRequest);
      return route.fulfill({ status: 204, headers: { 'X-Request-Id': requestId } });
    }
    return success(route, {
      languages: state.problem.allowedLanguages.map(({ id }) => {
        const overridden = id === 'c' && writes[1];
        const entry = overridden || writes[0];
        return {
          languageId: id,
          limitSource: !entry ? null : overridden ? 'OVERRIDE' : id === 'cpp' ? 'BASE' : 'DERIVED',
          method: entry ? 'MANUAL' : null,
          calibrationId: entry ? (overridden ? userId : calibrationId) : null,
          cpuNs: entry?.cpuNs ?? null,
          memoryBytes: entry?.memoryBytes ?? null,
          clockNs: entry?.clockNs ?? null,
          cpuCapped: false,
          memoryCapped: false,
          unavailableReason: entry ? null : 'NO_CALIBRATION',
        };
      }),
    });
  });
  await page.goto('/admin/problems/' + problemId);
  const steps = page.getByRole('toolbar', { name: '出题步骤' });
  await expect(steps.getByRole('button')).toHaveCount(3);
  await steps.getByRole('button', { name: '运行限制' }).click();
  const panel = page.getByRole('region', { name: '运行限制', exact: true });
  await expect(panel.getByRole('textbox', { name: /参考程序/ })).toHaveCount(0);
  const save = panel.getByRole('button', { name: '保存限制' });
  await expect(save).toBeEnabled();
  const cpu = panel.getByLabel('CPU 时间');
  await cpu.fill('0');
  await expect(save).toBeDisabled();
  await cpu.fill('1250.5');
  await panel.getByLabel('内存').fill('128');
  await cpu.press('Enter');
  await expect(panel.getByText('运行限制已保存')).toBeVisible();
  expect(writes).toEqual([
    {
      languageId: 'cpp',
      kind: 'BASE',
      cpuNs: 1250500000,
      memoryBytes: 134217728,
      clockNs: null,
      testDataDigest: 'a'.repeat(64),
      expectedCalibrationId: null,
    },
  ]);
  await panel.getByRole('button', { name: '添加语言' }).click();
  await page.getByRole('option', { name: 'C', exact: true }).click();
  await page.getByRole('button', { name: '添加 1 门' }).click();
  await expect(panel.getByText('由手动基准推导')).toBeVisible();
  const review = page.getByRole('button', { name: /公开检查$|检查与公开/ });
  await expect(review).toHaveCount(1);
  await expect(review).toBeEnabled();
  await expect(save).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('desktop.png') });
  await review.click();
  await expect(page.getByRole('button', { name: '公开题目', exact: true })).toBeDisabled();
  await steps.getByRole('button', { name: '运行限制' }).click();
  await page.setViewportSize({ width: 360, height: 720 });
  await panel.getByRole('button', { name: '单独设置 C', exact: true }).click();
  await expect(cpu).toHaveValue('1250.5');
  await cpu.fill('2000');
  await panel.getByLabel('墙钟时间').fill('5000');
  await page.screenshot({ path: testInfo.outputPath('phone.png') });
  expect(
    await page.getByRole('main').evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  online = true;
  await panel.getByRole('button', { name: '保存覆盖' }).click();
  await expect(panel.getByText('单独设置 · 手动')).toBeVisible();
  expect(writes[1]).toEqual({
    languageId: 'c',
    kind: 'OVERRIDE',
    cpuNs: 2000000000,
    memoryBytes: 134217728,
    clockNs: 5000000000,
    testDataDigest: 'a'.repeat(64),
    expectedCalibrationId: calibrationId,
  });
  await review.click();
  await expect(page.getByRole('heading', { name: '已满足公开条件' })).toBeVisible();
  await page.getByRole('button', { name: '公开题目', exact: true }).click();
  await expect.poll(() => state.problem.visibility).toBe('PUBLIC');
  expect(state.problem.allowedLanguages.map((item) => item.starterCode)).toEqual(['', '']);
  expect(execution).toEqual([]);
});

test('an expired base and override remain proposals across reloads and require separate confirmation', async ({
  page,
}, testInfo) => {
  const state = await backend(page, 'ADMIN');
  state.problem = {
    ...state.problem,
    visibility: 'PUBLIC',
    publishedAt: time,
    allowedLanguages: [c, cpp],
  };
  state.ready = [];
  const writes: SetProblemLimitsRequest[] = [];
  await page.route('**/api/admin/problems/*/limits', (route) => {
    if (route.request().method() === 'PUT') {
      writes.push(route.request().postDataJSON() as SetProblemLimitsRequest);
      state.ready = ['cpp', 'c'];
      return route.fulfill({ status: 204, headers: { 'X-Request-Id': requestId } });
    }
    return success(route, {
      languages: state.problem.allowedLanguages.map(({ id }) => {
        const saved = writes.find((item) => item.languageId === id);
        const derived = !saved && writes.length > 0;
        return {
          languageId: id,
          limitSource: saved?.kind ?? (derived ? 'DERIVED' : null),
          method: saved || derived ? 'MANUAL' : null,
          cpuNs: saved?.cpuNs ?? (derived ? 1260000000 : null),
          memoryBytes: saved?.memoryBytes ?? (derived ? 134217728 : null),
          clockNs: saved?.clockNs ?? null,
          calibrationId: !writes.length
            ? null
            : saved?.kind === 'OVERRIDE'
              ? userId
              : calibrationId,
          cpuCapped: false,
          memoryCapped: false,
          unavailableReason: writes.length ? null : 'NO_CALIBRATION',
          previous: saved
            ? undefined
            : {
                kind: id === 'cpp' ? 'BASE' : 'OVERRIDE',
                method: id === 'cpp' ? 'BENCHMARK' : 'MANUAL',
                cpuNs: id === 'cpp' ? 1250500000 : 2000000000,
                memoryBytes: 134217728,
                clockNs: id === 'cpp' ? 5000000000 : null,
              },
        };
      }),
    });
  });
  await page.goto('/admin/problems/' + problemId + '?panel=calibration');
  const cpu = page.getByLabel('CPU 时间');
  await expect(cpu).toHaveValue('1250.5');
  await expect(page.getByRole('link', { name: /查看已公开题面，暂不可作答/ })).toBeVisible();
  await page.reload();
  await expect(cpu).toHaveValue('1250.5');
  await expect(page.getByLabel('墙钟时间')).toHaveValue('5000');
  await expect(page.getByText(/已填入上次基准（标程标定）/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('expired.png') });
  await page.getByRole('button', { name: '保存限制' }).click();
  const confirm = page.getByRole('dialog', { name: '更新公开题的运行限制？' });
  await expect(confirm).toContainText('C++ · 1250.5 ms · 128 MiB · 墙钟 5000 ms');
  await confirm.getByRole('button', { name: '取消' }).click();
  expect(writes).toEqual([]);
  await cpu.press('Control+s');
  await confirm.getByRole('button', { name: '保存限制' }).click();
  await expect(page.getByText('运行限制已保存')).toBeVisible();
  await expect(page.getByRole('button', { name: '保存限制' })).toHaveCount(0);
  expect(writes).toEqual([
    {
      languageId: 'cpp',
      kind: 'BASE',
      cpuNs: 1250500000,
      memoryBytes: 134217728,
      clockNs: 5000000000,
      testDataDigest: 'a'.repeat(64),
      expectedCalibrationId: null,
    },
  ]);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole('button', { name: '单独设置 C', exact: true }).click();
  await expect(cpu).toHaveValue('2000');
  await expect(page.getByText('当前生效 · C · 1260 ms · 128 MiB · 墙钟 自动')).toBeInViewport();
  await expect(page.getByText(/已填入上次单独设置/)).toBeInViewport();
  expect(
    await page.getByRole('main').evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('override.png') });
  await page.getByRole('button', { name: '保存覆盖' }).click();
  await confirm.getByRole('button', { name: '保存覆盖' }).click();
  await expect(page.getByText('单独设置 · 手动', { exact: true })).toBeVisible();
  expect(writes[1]).toEqual({
    languageId: 'c',
    kind: 'OVERRIDE',
    cpuNs: 2000000000,
    memoryBytes: 134217728,
    clockNs: null,
    testDataDigest: 'a'.repeat(64),
    expectedCalibrationId: calibrationId,
  });
});

test('@core editing a Unicode title leaves Markdown, blank strings and absent explanations intact', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  const original = {
    statementMarkdown: '\n    a + b\n',
    inputDescriptionMarkdown: '两个数  \n以空格分隔\n',
    outputDescriptionMarkdown: '    a + b  ',
    constraintsMarkdown: '    0 <= a\n    b <= 9  \n',
    hintMarkdown: '',
    samples: [
      { ordinal: 1, input: '1 2\n', output: '3\n', explanationMarkdown: '    1 + 2  \n' },
      { ordinal: 2, input: '3 4', output: '7', explanationMarkdown: '' },
      { ordinal: 3, input: '4 5', output: '9', explanationMarkdown: null },
    ],
  };
  Object.assign(state.problem, original);
  const writes: unknown[] = [];
  await page.route(`**/api/admin/problems/${problemId}`, (route) => {
    if (route.request().method() === 'PATCH') writes.push(route.request().postDataJSON());
    return route.fallback();
  });
  await page.goto('/admin/problems/' + problemId);
  const title = page.getByLabel('题目标题');
  const boundary = '𠀀'.repeat(512);
  await title.fill(boundary + '和');
  await expect(title).toHaveValue(boundary + '和');
  await expect(page.getByText('标题不能超过 512 个字符。')).toBeVisible();
  await title.press('ControlOrMeta+s');
  await title.fill(boundary);
  await expect(page.getByText('512 / 512')).toBeVisible();
  await expect.poll(() => state.problem.rowVersion).toBe(1);
  expect(writes).toEqual([expect.objectContaining({ ...original, title: boundary })]);
});

test('@core private limits and reference survive a failed write and read until permission expires', async ({
  page,
}) => {
  await backend(page, 'ADMIN');
  let writes = 0;
  let failure: ((route: Route) => Promise<void>) | undefined;
  const problemError = (route: Route, status: number) =>
    route.fulfill({
      status,
      contentType: 'application/problem+json',
      headers: { 'X-Request-Id': requestId },
      json: {
        type: 'about:blank',
        title: '请求失败',
        status,
        code:
          status === 403
            ? 'FORBIDDEN'
            : status === 429
              ? 'TOO_MANY_REQUESTS'
              : 'SERVICE_UNAVAILABLE',
        meta: { requestId },
      },
    });
  await page.route(`**/api/admin/problems/${problemId}`, (route) =>
    failure ? failure(route) : route.fallback(),
  );
  await page.route('**/api/admin/problems/*/limits', (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    writes++;
    failure = (route) => problemError(route, writes === 1 ? 503 : 403);
    return problemError(route, 503);
  });
  await page.goto('/admin/problems/' + problemId + '?panel=calibration');
  const cpu = page.getByLabel('CPU 时间');
  await cpu.fill('1500');
  const benchmark = page.getByRole('button', { name: '用标程标定' });
  const reference = page.getByRole('textbox', { name: 'C++ 参考程序编辑器' });
  await benchmark.click();
  await reference.fill('int private_draft;');
  await page.getByRole('button', { name: '手动设置' }).click();
  const save = page.getByRole('button', { name: '保存限制', exact: true });
  await save.click();
  const notice = page.getByText('暂时无法核对最新题目');
  await expect(notice).toBeVisible();
  const retry = page.getByRole('button', { name: '重新加载', exact: true });
  const transient: Array<(route: Route) => Promise<void>> = [
    (route) => problemError(route, 429),
    (route) =>
      route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' }),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'X-Request-Id': requestId },
        body: '{"data":',
      }),
    (route) => route.abort('connectionfailed'),
  ];
  for (const fail of transient) {
    let release!: () => void;
    const response = new Promise<void>((resolve) => {
      release = resolve;
    });
    failure = async (route) => {
      await response;
      await fail(route);
    };
    await retry.click();
    await expect(retry).toBeDisabled();
    release();
    await expect(retry).toBeEnabled();
    await expect(notice).toBeVisible();
    await expect(cpu).toBeHidden();
    await page.keyboard.press('ControlOrMeta+s');
    expect(writes).toBe(1);
  }
  failure = undefined;
  await retry.click();
  await expect(cpu).toHaveValue('1500');
  await benchmark.click();
  await expect(reference).toHaveText('int private_draft;');
  expect(writes).toBe(1);
  await page.getByRole('button', { name: '手动设置' }).click();
  await save.click();
  await expect(page.getByText('工作台无法加载')).toBeVisible();
  failure = undefined;
  await retry.click();
  await expect(cpu).toHaveValue('1000');
  await benchmark.click();
  await expect(reference).toHaveText('');
  expect(writes).toBe(2);
});

test('@core a stale manual edit cannot overwrite newer limits and public changes require confirmation', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem = { ...state.problem, visibility: 'PUBLIC', publishedAt: time };
  const attempts: SetProblemLimitsRequest[] = [];
  await page.route('**/api/admin/problems/*/limits', (route) => {
    if (route.request().method() === 'PUT') {
      attempts.push(route.request().postDataJSON() as SetProblemLimitsRequest);
      return route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        headers: { 'X-Request-Id': requestId },
        json: {
          type: 'about:blank',
          title: '限制已更新',
          status: 409,
          code: 'JUDGING_STATE_CONFLICT',
          meta: { requestId },
        },
      });
    }
    return success(route, {
      languages: [
        {
          languageId: 'cpp',
          limitSource: 'BASE',
          cpuNs: attempts.length ? 2000000000 : 1000000000,
          memoryBytes: 268435456,
          clockNs: null,
          calibrationId: attempts.length ? userId : calibrationId,
          method: 'BENCHMARK',
          cpuCapped: false,
          memoryCapped: false,
          unavailableReason: null,
        },
      ],
    });
  });
  await page.goto('/admin/problems/' + problemId + '?panel=calibration');
  const cpu = page.getByLabel('CPU 时间');
  await cpu.fill('1500');
  const save = page.getByRole('button', { name: '保存限制', exact: true });
  await save.click();
  const dialog = page.getByRole('dialog', { name: '更新公开题的运行限制？' });
  await dialog.getByRole('button', { name: '取消' }).click();
  expect(attempts).toEqual([]);
  await save.click();
  await dialog.getByRole('button', { name: '保存限制' }).click();
  await expect(page.getByRole('alert')).toContainText('限制已更新');
  await expect(cpu).toHaveValue('1500');
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: '放弃草稿并重新载入' }).click();
  await expect(cpu).toHaveValue('2000');
  expect(attempts.map((item) => item.expectedCalibrationId)).toEqual([calibrationId]);
});

test('replacing a removed base rechecks the derived record before accepting confirmation', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  state.problem = { ...state.problem, allowedLanguages: [c] };
  let record = calibrationId;
  const writes: string[] = [];
  await page.route('**/api/admin/problems/*/limits', (route) => {
    if (route.request().method() === 'PUT') {
      writes.push(route.request().method());
      return route.fulfill({ status: 204, headers: { 'X-Request-Id': requestId } });
    }
    return success(route, {
      languages: [
        {
          languageId: 'c',
          limitSource: 'DERIVED',
          cpuNs: 1_000_000_000,
          memoryBytes: 268435456,
          clockNs: null,
          calibrationId: record,
          method: 'BENCHMARK',
          cpuCapped: false,
          memoryCapped: false,
          unavailableReason: null,
        },
      ],
    });
  });
  await page.goto('/admin/problems/' + problemId + '?panel=calibration');
  await expect(page.getByText('由标定基准推导')).toBeVisible();
  await page.getByRole('button', { name: '返回基准' }).click();
  await page.getByLabel('CPU 时间').fill('1100');
  record = userId;
  await page.getByRole('button', { name: '保存限制' }).click();
  const dialog = page.getByRole('dialog', { name: '更换基准语言？' });
  await expect(dialog).toContainText('限制已变化');
  await expect(dialog.getByRole('button', { name: '保存限制' })).toBeDisabled();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(page.getByLabel('CPU 时间')).toHaveValue('1100');
  expect(writes).toEqual([]);
});

test('@core admin autosave keeps the original account through CSRF refresh and discards its draft on account switch', async ({
  page,
}) => {
  const state = await backend(page, 'ADMIN');
  const owners: string[] = [];
  await page.route('**/api/admin/problems/' + problemId, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    owners.push(route.request().headers()['x-expected-user-id'] ?? '');
    const first = owners.length === 1;
    const status = first ? 403 : 409;
    const code = first ? 'CSRF_REJECTED' : 'SESSION_CHANGED';
    const title = first ? 'CSRF 校验失败' : '登录账号已切换';
    return route.fulfill({
      status,
      headers: { 'X-Request-Id': requestId },
      contentType: 'application/problem+json',
      json: {
        type: 'urn:cherry-oj:problem:' + code.toLowerCase().replaceAll('_', '-'),
        title,
        detail: title,
        status,
        code,
        instance: 'urn:cherry-oj:request:' + requestId,
        meta: { requestId },
      },
    });
  });
  await page.clock.install();
  await page.goto('/admin/problems/' + problemId);
  const title = page.getByRole('textbox', { name: '题目标题', exact: true });
  await title.fill('仅属于原管理员');
  await expect.poll(() => owners).toEqual([userId, userId]);
  await expect(page.getByText(/登录账号已切换/).first()).toBeVisible();
  await expect(title).toHaveValue('仅属于原管理员');
  await expect(page.getByRole('dialog')).toBeHidden();
  state.accountId = calibrationId;
  await page.clock.fastForward(20000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(title).toHaveValue(state.problem.title);
  expect(owners).toEqual([userId, userId]);
});
