import { expect, type Page, type Route, test } from '@playwright/test';
import axe from 'axe-core';

import type { AdminProblem, ProblemLanguageInput } from '../src/generated/api/types.gen.js';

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
            id: userId,
            username: 'multi-user',
            role,
            status: 'ACTIVE',
            passwordChangeRequired: false,
            createdAt: time,
            updatedAt: time,
            rowVersion: 0,
          },
        });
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

function stageButton(page: Page, name: '基础信息' | '语言配置') {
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
  await expect(page.getByText('已配置 3 门 · 可作答 2 门')).toBeVisible();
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
  await expect(page.getByRole('textbox', { name: 'C 参考程序编辑器', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /标定方式$/ })).toContainText('基础标定');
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
    await expect(stageButton(page, '基础信息')).toHaveCSS('height', '40px');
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
  const languages = stageButton(page, '语言配置');
  const basics = stageButton(page, '基础信息');
  await expect(basics).toHaveAttribute('aria-current', 'location');
  await expect(basics).toHaveCSS('font-size', '14px');
  await expect(page.getByRole('textbox', { name: '题目标题', exact: true })).toHaveCSS(
    'font-size',
    '24px',
  );
  const editor = page.getByRole('textbox', { name: '题目正文', exact: true });
  await expect(editor.locator('p').first()).toHaveCSS('font-size', '14px');
  await expect(basics).toHaveCSS('height', '36px');
  await expect(page.getByRole('button', { name: '加粗', exact: true })).toHaveCSS('height', '32px');
  await expect(languageSection).toBeHidden();
  await languages.click();
  await expect(languageSection.getByRole('textbox', { name: 'C++ 起始代码' })).toBeVisible();
  const cppOption = languageSection.getByRole('button', { name: '编辑 C++', exact: true });
  const cOption = languageSection.getByRole('button', { name: '编辑 C', exact: true });
  await expect(cppOption).toHaveAccessibleDescription('可作答');
  await expect(languageSection.getByText('已配置 1 门 · 可作答 1 门')).toBeVisible();
  await expect(cppOption).toHaveAttribute('aria-pressed', 'true');
  await expect(languageSection.getByRole('button', { name: /^添加 / })).toHaveCount(3);
  await expect(languageSection.getByRole('button', { name: '当前语言操作' })).toHaveCount(0);
  await languageSection.getByRole('button', { name: '添加 C', exact: true }).click();
  await expect(cOption).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('textbox', { name: 'C 起始代码', exact: true }).fill(c.starterCode);
  await expect
    .poll(() => state.problem.allowedLanguages.map((item) => item.id))
    .toEqual(['cpp', 'c']);
  await expect(
    page.getByRole('status').filter({ hasText: /^已保存 \d{1,2}:\d{2}$/ }),
  ).toBeVisible();
  await expect(cOption).toHaveAccessibleDescription('可作答');
  await expect(languageSection.getByText('已配置 2 门 · 可作答 2 门')).toBeVisible();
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
  await choose(page, '标定语言', 'C');
  await choose(page, '标定方式', '覆盖标定');
  const calibration = page.getByRole('region', { name: '标定', exact: true });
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
  await calibration.getByRole('button', { name: '检查与公开' }).click();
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
  await stageButton(page, '语言配置').click();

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
  await stageButton(page, '语言配置').click();
  await page.getByRole('button', { name: '添加 Java 21', exact: true }).click();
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
  await expect(section.getByRole('textbox', { name: '语言 47 起始代码' })).toBeVisible();
  await expect(section.getByText('已保存 12 门 · 待新增 1 门')).toBeVisible();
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
  await stageButton(page, '语言配置').click();
  const section = page.getByRole('region', { name: '题目语言配置', exact: true });
  const editCpp = section.getByRole('button', { name: '编辑 C++', exact: true });
  const editC = section.getByRole('button', { name: '编辑 C', exact: true });
  await expect(editCpp).toHaveAccessibleDescription('可作答');
  await expect(editC).toHaveAccessibleDescription('缺驱动');
  await expect(section.getByText(/1 门待补齐/)).toBeVisible();
  await editC.click();
  await section.getByRole('button', { name: '填入骨架' }).click();
  await expect(editC).toHaveAccessibleDescription('仅有骨架 · 未保存');
  await editCpp.click();
  await section.getByRole('button', { name: '当前语言操作' }).click();
  await page.getByRole('menuitem', { name: '移除 C++', exact: true }).click();
  await page.getByRole('button', { name: '移除语言', exact: true }).click();
  const restore = section.getByRole('button', { name: '撤销移除 C++', exact: true });
  await expect(restore).toContainText('待移除');
  await restore.click();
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
  await stageButton(page, '语言配置').click();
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
  await stageButton(page, '语言配置').click();
  const editor = page.getByRole('textbox', { name: 'C++ 起始代码', exact: true });
  const starter = cpp.starterCode + ' // unsaved edit';
  await editor.fill(starter);
  await stageButton(page, '基础信息').click();
  await expect(editor).toBeHidden();
  const failed = page.getByRole('button', { name: '保存失败', exact: true });
  await failed.click();
  const alert = page.getByRole('alert').filter({ hasText: '语言配置保存失败' });
  await expect(alert).toBeFocused();
  expect(state.problem.allowedLanguages[0]?.starterCode).toBe(cpp.starterCode);
  await alert.getByRole('button', { name: '重试保存语言' }).click();
  await expect(failed).toBeHidden();
  await expect.poll(() => state.problem.allowedLanguages[0]?.starterCode).toBe(starter);
  await stageButton(page, '语言配置').click();
  await expect(editor).toHaveText(starter);
});

test('published workbench reports partial saves and retries just the language draft', async ({
  page,
}) => {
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
  await stageButton(page, '语言配置').click();
  await editor.fill(starter);
  await stageButton(page, '基础信息').click();
  await page.getByRole('button', { name: '保存题面和语言并生效', exact: true }).click();

  const failure = page.getByRole('alert').filter({ hasText: '题面已保存并生效，语言配置保存失败' });
  await expect(failure).toBeVisible();
  await stageButton(page, '语言配置').click();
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
        cpuCapped: false,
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
    const failed = sent.length === 1;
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
        verdict: failed ? 'WA' : 'AC',
        maxCpuNs: null,
        maxMemoryBytes: null,
        maxClockNs: null,
      },
      errorMessage: failed ? 'REFERENCE_WA' : null,
      createdAt: time,
      updatedAt: time,
      rowVersion: 0,
    });
  });

  await page.goto(`/admin/problems/${problemId}?panel=calibration`);
  const calibration = page.getByRole('region', { name: '标定', exact: true });
  const cpu = calibration.getByLabel('CPU 时间 (秒)');
  const clock = calibration.getByLabel('墙钟时间 (秒)');
  await expect(calibration.getByText(/当前生效限制（基础标定）/)).toBeVisible();
  await expect(cpu).toHaveValue('1.2');
  await cpu.fill('2.5');

  await choose(page, '标定语言', 'C');
  await expect(calibration.getByText(/当前生效限制（推导）/)).toBeVisible();
  await expect(calibration.getByRole('button', { name: /标定方式$/ })).toContainText('覆盖标定');
  await expect(cpu).toHaveValue('1.001');
  await clock.fill('4');
  await choose(page, '标定方式', '基础标定');
  await expect(clock).toHaveValue('');
  await choose(page, '标定语言', 'C++');
  await expect(cpu).toHaveValue('2.5');
  await choose(page, '标定语言', 'C');
  await choose(page, '标定方式', '覆盖标定');
  await expect(clock).toHaveValue('4');
  await expect(cpu).toHaveValue('1.001');

  const reference = calibration.getByRole('textbox', { name: 'C 参考程序编辑器', exact: true });
  const run = calibration.getByRole('button', { name: '运行参考程序标定', exact: true });
  await reference.fill(c.starterCode);
  await run.click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(calibration.getByRole('button', { name: /标定语言$/ })).toBeDisabled();
  await expect(calibration.getByRole('button', { name: /标定方式$/ })).toBeDisabled();
  await expect(cpu).toBeDisabled();
  releaseFailure();
  await expect(calibration.getByRole('alert')).toContainText('参考代码判定为答案错误');
  await expect(reference).toHaveText(c.starterCode);
  await run.click();
  await expect(calibration.getByRole('status').filter({ hasText: '标定已生效' })).toBeVisible();
  await expect(reference).toHaveText('');
  await reference.fill('new reference');
  await expect(calibration.getByRole('status').filter({ hasText: '标定已生效' })).toHaveCount(0);
  expect(sent).toEqual(
    Array.from({ length: 2 }, () => ({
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

test('language switching restores separate drafts and sends the selected language to run and submit', async ({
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
  await expect(page.getByText('此题目暂时没有就绪的作答语言。', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '提交', exact: true })).toHaveCount(0);
  state.failReadiness = true;
  await page.reload();
  await expect(page.getByRole('button', { name: '重试可用语言' })).toBeVisible();
  state.failReadiness = false;
  state.ready = ['cpp'];
  await page.getByRole('button', { name: '重试可用语言' }).click();
  await expect(page.getByRole('button', { name: '提交', exact: true })).toBeEnabled();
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
