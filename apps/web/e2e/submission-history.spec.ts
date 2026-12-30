import { expect, type Page, type Route, test } from '@playwright/test';

const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
const userId = 'd0e35399-6487-4ac8-8138-8d5bd60eb003';
const problemId = '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772';
const submissionId = '273d4d76-103e-4978-a592-dd05ba776781';
const historicalSource = '// historical attempt\nint main() { return 1; }';
const starter = 'int main() { return 0; }';
const cpp = { id: 'cpp', displayName: 'C++', starterCode: starter };
const c = { id: 'c', displayName: 'C', starterCode: 'int main(void) { return 0; }' };
const row = {
  id: submissionId,
  problemId,
  problemTitle: '求和练习',
  languageId: 'cpp',
  status: 'DONE',
  createdAt: '2026-09-07T01:00:00Z',
  verdict: 'WA',
  cpuNs: 1200000,
  memoryBytes: 4096,
};
async function success(route: Route, data: unknown, meta: object = {}) {
  await route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    body: JSON.stringify({ data, meta: { requestId, ...meta } }),
  });
}
async function setup(page: Page) {
  const state = {
    loggedIn: true,
    sourceRequests: 0,
    judgingReads: 0,
    creates: 0,
    readyLanguages: [cpp],
    directory: [
      { id: 'c', displayName: 'C' },
      { id: 'cpp', displayName: 'C++' },
      { id: 'retired', displayName: '历史语言' },
    ],
    queries: [] as string[],
  };
  await page.route('**/api/auth/session', (route) =>
    success(
      route,
      state.loggedIn
        ? {
            authenticated: true,
            user: {
              id: userId,
              username: 'history-user',
              role: 'USER',
              status: 'ACTIVE',
              passwordChangeRequired: false,
              createdAt: '2026-09-07T01:00:00Z',
              updatedAt: '2026-09-07T01:00:00Z',
              rowVersion: 0,
            },
          }
        : { authenticated: false },
    ),
  );
  await page.route('**/api/languages', (route) => success(route, { items: state.directory }));
  await page.route('**/api/problems/history-sum/languages', (route) =>
    success(route, { items: state.readyLanguages }),
  );
  await page.route('**/api/problems/history-sum', (route) =>
    success(route, {
      problemId,
      slug: 'history-sum',
      codeMode: 'ACM',
      title: '求和练习',
      difficulty: 'EASY',
      tags: ['基础'],
      statementMarkdown: '计算两个数的和。',
      inputDescriptionMarkdown: '两个整数',
      outputDescriptionMarkdown: '输出和',
      constraintsMarkdown: '',
      hintMarkdown: '',
      samples: [{ ordinal: 1, input: '1 2', output: '3', explanationMarkdown: '' }],
      allowedLanguages: [cpp, c],
    }),
  );
  await page.route('**/api/submissions**', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'POST') {
      state.creates++;
      return success(route, row);
    }
    if (url.pathname.endsWith('/source')) {
      state.sourceRequests++;
      expect(route.request().headers()['x-expected-user-id']).toBe(userId);
      return success(route, {
        submissionId,
        problemId,
        languageId: 'cpp',
        source: historicalSource,
      });
    }
    if (url.pathname === `/api/submissions/${submissionId}`) {
      if (state.judgingReads > 0) {
        state.judgingReads--;
        return success(route, { ...row, status: 'JUDGING', verdict: undefined });
      }
      return success(route, row);
    }
    state.queries.push(url.search);
    expect(url.searchParams.get('problemId')).toBe(problemId);
    expect(route.request().headers()['x-expected-user-id']).toBe(userId);
    const pageNo = Number(url.searchParams.get('page') ?? '1');
    const empty = url.searchParams.get('verdict') === 'AC';
    return success(route, empty ? [] : [row], {
      pagination: {
        kind: 'page',
        page: pageNo,
        size: 20,
        totalElements: empty ? 0 : 21,
        totalPages: empty ? 0 : 2,
      },
    });
  });
  return state;
}
function editor(page: Page) {
  return page.getByRole('textbox', { name: /^C\+\+ 代码编辑器/ });
}
async function code(page: Page) {
  return (await page.locator('.monaco-editor .view-lines').innerText())
    .replaceAll('\u00a0', ' ')
    .trim();
}
async function replace(page: Page, source: string) {
  await editor(page).focus();
  await editor(page).press('Control+a');
  await page.keyboard.insertText(source);
}
async function openHistory(page: Page) {
  await page.getByRole('tab', { name: '提交记录', exact: true }).click();
  await page.getByRole('button', { name: /WA · 答案错误/ }).click();
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toContainText(
    'historical attempt',
  );
}

test('a result opens only that submission’s code without changing the draft or submitting', async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto(`/problems/history-sum?submissionId=${submissionId}`);
  await expect(page.getByRole('tab', { name: '提交结果', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await replace(page, '// working copy');
  await page.getByRole('button', { name: '专注编辑' }).click();
  const view = page.getByRole('button', { name: '查看提交代码' });
  await expect(view).toBeVisible();
  expect(state.sourceRequests).toBe(0);
  await view.click();
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toContainText(
    'historical attempt',
  );
  await expect(page.getByRole('tab', { name: '提交记录', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(new URL(page.url()).searchParams.get('historySubmissionId')).toBe(submissionId);
  expect(state.sourceRequests).toBe(1);
  await expect.poll(() => code(page)).toBe('// working copy');
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expect.poll(() => code(page)).toBe('// working copy');
  await expect(view).toBeHidden();
  await page.getByRole('tab', { name: '测试', exact: true }).click();
  await expect(page.getByRole('tab', { name: '提交结果', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await view.click();
  await expect(page.getByRole('tab', { name: '提交记录', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toContainText(
    'historical attempt',
  );
  expect(state.creates).toBe(0);
});

test('a mobile submission link lands on its result and loads code only on request', async ({
  page,
}) => {
  const state = await setup(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/problems/history-sum?submissionId=${submissionId}`);
  await expect(page.getByRole('tab', { name: '测试', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const result = page.getByRole('tabpanel', { name: '提交结果', exact: true });
  await expect(result.getByText('WA · 答案错误', { exact: true })).toBeVisible();
  await expect(result.getByText(`#${submissionId.slice(-8)}`, { exact: true })).toBeVisible();
  expect(state.sourceRequests).toBe(0);
  await result.getByRole('button', { name: '查看提交代码' }).click();
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toContainText(
    'historical attempt',
  );
  expect(state.sourceRequests).toBe(1);
  await page.getByRole('button', { name: '返回提交结果' }).click();
  await expect(result).toBeVisible();
  await result.getByRole('button', { name: '查看提交代码' }).click();
  await expect(page.getByRole('button', { name: '返回提交结果' })).toBeVisible();
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await page.getByRole('tab', { name: '提交记录', exact: true }).click();
  await expect(page.getByRole('region', { name: '本题提交记录' })).toBeVisible();
  await expect(page.getByRole('button', { name: /WA · 答案错误/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('tab', { name: '代码', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(state.creates).toBe(0);
});

test('@core tabs and history preserve the editor; load requires confirmation and retains URL state', async ({
  page,
}) => {
  const state = await setup(page);
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/problems/history-sum');
  await expect(editor(page)).toBeVisible();
  await replace(page, '// current draft');
  await openHistory(page);
  const back = page.getByRole('button', { name: '返回提交记录', exact: true });
  await expect(back).toBeFocused();
  const historicalCode = page.getByRole('region', { name: '历史代码', exact: true });
  await expect(historicalCode.getByText('只读', { exact: true })).toBeVisible();
  await expect(historicalCode.getByRole('button', { name: '复制历史代码' })).toBeEnabled();
  const snapshot = page.getByRole('region', { name: '历史提交结果', exact: true });
  await expect(snapshot.getByText('C++', { exact: true })).toBeVisible();
  await expect(snapshot.locator('time')).toHaveAttribute('datetime', row.createdAt);
  await expect(snapshot.getByText(`#${submissionId.slice(-8)}`, { exact: true })).toBeVisible();
  await expect.poll(() => code(page)).toBe('// current draft');
  await page.getByRole('button', { name: '载入编辑器', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('新提交按题目当前的测试数据判题');
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect.poll(() => code(page)).toBe('// current draft');
  await page.getByRole('tab', { name: '题目描述', exact: true }).click();
  await page.getByRole('tab', { name: '提交记录', exact: true }).click();
  await expect.poll(() => code(page)).toBe('// current draft');
  await page.getByRole('button', { name: '载入编辑器', exact: true }).click();
  await page.getByRole('button', { name: '确认载入', exact: true }).click();
  await expect.poll(() => code(page)).toBe(historicalSource);
  expect(state.creates).toBe(0);
  await back.click();
  await expect(page.getByRole('button', { name: /WA · 答案错误/ })).toBeFocused();
  await page.getByRole('button', { name: '下一页' }).click();
  await expect(page).toHaveURL(/historyPage=2/);
  await page.reload();
  await expect(page.getByRole('navigation', { name: '提交记录分页' })).toContainText('2 / 2');
  await expect.poll(() => code(page)).toBe(historicalSource);
  const measurements = await page
    .locator('[data-record-row]')
    .first()
    .evaluate((el) => {
      const style = getComputedStyle(el);
      const labelId = el.querySelector('button')?.getAttribute('aria-labelledby');
      const title = labelId ? document.getElementById(labelId) : null;
      return {
        height: el.getBoundingClientRect().height,
        padding: style.paddingInline,
        gap: style.gap,
        fontSize: title ? getComputedStyle(title).fontSize : null,
        lineHeight: title ? getComputedStyle(title).lineHeight : null,
      };
    });
  await test.info().attach('history-row-measurements', {
    body: JSON.stringify(measurements),
    contentType: 'application/json',
  });
  expect(measurements.height).toBeGreaterThanOrEqual(44);
  expect(measurements.fontSize).toBe('14px');
  await page.screenshot({ path: '/tmp/cherry-submission-history-list.png', fullPage: true });
  // 行尾箭头和键盘应能打开同一条历史记录。
  const record = page.locator('[data-record-row]').first();
  const width = await record.evaluate((el) => el.clientWidth);
  await record.click({ position: { x: width - 24, y: measurements.height / 2 } });
  await expect(back).toBeFocused();
  await back.click();
  await expect(record.getByRole('button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(back).toBeFocused();
});

test('source is not polled and logout hides historical code', async ({ page }) => {
  const state = await setup(page);
  state.judgingReads = 2;
  await page.goto('/problems/history-sum?tab=submissions');
  await page.getByRole('button', { name: /WA · 答案错误/ }).click();
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toBeVisible();
  await expect.poll(() => state.sourceRequests).toBe(1);
  await page.screenshot({ path: '/tmp/cherry-submission-history-detail.png', fullPage: true });
  await expect(page.getByText('WA · 答案错误', { exact: true })).toBeVisible({ timeout: 10000 });
  expect(state.sourceRequests).toBe(1);
  state.loggedIn = false;
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  // Session polling is an existing workbench boundary; don't alter application caches from a test.
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).not.toBeVisible({
    timeout: 20000,
  });
  await expect(page.getByRole('link', { name: '登录后查看提交记录' })).toBeVisible();
});

test('mobile tabs keep code and history separate and visitors can read the statement', async ({
  page,
}) => {
  const state = await setup(page);
  await page.setViewportSize({ width: 320, height: 750 });
  await page.goto('/problems/history-sum');
  const panes = page.getByRole('tablist', { name: '答题区域' });
  await expect(panes.getByRole('tab')).toHaveText(['题目', '代码', '测试', '提交记录']);
  await expect(page.getByRole('tablist', { name: '题目内容' })).toBeHidden();
  await panes.getByRole('tab', { name: '提交记录' }).click();
  await expect(page.getByRole('button', { name: /WA · 答案错误/ })).toBeVisible();
  const attempt = page.getByRole('listitem').filter({ hasText: /WA · 答案错误/ });
  await expect(attempt.locator('time')).toBeVisible();
  await expect(attempt.locator('time')).toHaveAttribute('datetime', row.createdAt);
  await page.screenshot({ path: '/tmp/cherry-submission-history-mobile.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await panes.getByRole('tab', { name: '代码' }).click();
  await expect(editor(page)).toBeVisible();
  await panes.getByRole('tab', { name: '题目' }).click();
  await expect(page.getByText('计算两个数的和。')).toBeVisible();
  await expect(page.getByRole('button', { name: /WA · 答案错误/ })).toBeHidden();
  await panes.getByRole('tab', { name: '提交记录' }).click();
  await expect(page.getByRole('button', { name: /WA · 答案错误/ })).toBeVisible();
  state.loggedIn = false;
  await page.reload();
  await expect(page.getByRole('link', { name: '登录后查看提交记录' })).toBeVisible();
  await page.getByRole('tab', { name: '题目描述', exact: true }).click();
  await expect(page.getByText('计算两个数的和。')).toBeVisible();
});

test('mobile history switches only to ready languages and focuses the editor after confirmation', async ({
  page,
}) => {
  const state = await setup(page);
  state.readyLanguages = [c, cpp];
  await page.setViewportSize({ width: 320, height: 750 });
  await page.goto('/problems/history-sum');
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  const cEditor = page.getByRole('textbox', { name: /^C 代码编辑器/ });
  await cEditor.focus();
  await cEditor.press('Control+a');
  await page.keyboard.insertText('// independent C draft');
  await openHistory(page);
  await page.getByRole('button', { name: '切换到 C++', exact: true }).click();
  const load = page.getByRole('button', { name: '载入编辑器', exact: true });
  await expect(load).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await load.click();
  await expect(page.getByRole('dialog')).toContainText('C++ 草稿');
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(load).toBeFocused();
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expect.poll(() => code(page)).toBe(starter);
  await page.getByRole('tab', { name: '提交记录', exact: true }).click();
  await load.click();
  await page.getByRole('button', { name: '确认载入', exact: true }).click();
  await expect(page.getByRole('tab', { name: '代码', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(editor(page)).toBeFocused();
  await expect.poll(() => code(page)).toBe(historicalSource);
  expect(state.creates).toBe(0);
  await page.getByRole('button', { name: /作答语言$/ }).click();
  await page.getByRole('option', { name: 'C', exact: true }).click();
  await expect.poll(() => code(page)).toBe('// independent C draft');
});

test('history offers copying when the submitted language is unavailable', async ({ page }) => {
  const state = await setup(page);
  state.readyLanguages = [c];
  await page.goto('/problems/history-sum');
  await openHistory(page);
  await expect(page.getByRole('button', { name: '载入编辑器', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '复制历史代码', exact: true })).toBeEnabled();
  await expect(page.getByText('C++ 暂不可作答，可以复制历史代码。')).toBeVisible();
});

test('unavailable problems keep history and saved result links readable on mobile', async ({
  page,
}) => {
  const state = await setup(page);
  state.readyLanguages = [];
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/problems/history-sum?submissionId=${submissionId}`);
  await expect(page.getByRole('tab', { name: '题目', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('tab', { name: /^(代码|测试)$/ })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '提交记录' })).toBeVisible();
  await expect(page.getByText('计算两个数的和。')).toBeVisible();
  expect(state.sourceRequests).toBe(0);
  const link = page.getByRole('link', { name: '查看本次提交' });
  const refresh = page.getByRole('button', { name: '刷新可用语言' });
  const status = page.getByText('暂时无法作答，正在自动检查');
  const centerY = (element: Element) => {
    const { top, height } = element.getBoundingClientRect();
    return top + height / 2;
  };
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 640 });
    await expect(link).toBeInViewport({ ratio: 1 });
    await expect(refresh).toBeInViewport({ ratio: 1 });
    const row = await status.evaluate(centerY);
    expect(await link.evaluate(centerY)).toBeCloseTo(row, 0);
    expect(await refresh.evaluate(centerY)).toBeCloseTo(row, 0);
  }
  const catalog = page.getByRole('link', { name: '题库', exact: true });
  const switcher = page.getByRole('button', { name: /切换题目，当前题目/ });
  for (const scale of [125, 150, 200]) {
    await page.evaluate((value) => {
      document.documentElement.style.fontSize = `${value}%`;
    }, scale);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    for (const control of [catalog, switcher, link, refresh]) {
      await expect(control).toBeInViewport({ ratio: 1 });
      await control.click({ trial: true });
    }
    expect(await status.evaluate(centerY)).toBeLessThan(await link.evaluate(centerY));
    expect(await refresh.evaluate(centerY)).toBeCloseTo(await link.evaluate(centerY), 0);
  }
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await link.press('Enter');
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toContainText(
    'historical attempt',
  );
  await expect(page.getByRole('button', { name: '载入编辑器' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '复制历史代码' })).toBeEnabled();
  const sourceRequests = state.sourceRequests;
  state.readyLanguages = [cpp];
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('button', { name: '载入编辑器' })).toBeEnabled();
  await expect(page.getByRole('tab', { name: '提交记录' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(state.sourceRequests).toBe(sourceRequests);
  expect(state.creates).toBe(0);
});

test('guests get a reading view and a working login link when answering recovers', async ({
  page,
}) => {
  const state = await setup(page);
  state.loggedIn = false;
  state.readyLanguages = [];
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/problems/history-sum');
  await expect(page.getByText('暂时无法作答，正在自动检查')).toBeVisible();
  await expect(page.getByText('计算两个数的和。')).toBeVisible();
  await expect(page.getByRole('tab', { name: '提交记录' })).toHaveCount(0);
  const login = page.getByRole('link', { name: '登录后编写代码' });
  await expect(login).toHaveCount(0);
  state.readyLanguages = [cpp];
  await page.getByRole('button', { name: '刷新可用语言' }).press('Enter');
  await expect(login).toHaveAttribute('href', /history-sum.*cpp/);
  await expect(page.getByRole('tab', { name: '起始代码' })).toBeVisible();
  expect(state.queries).toHaveLength(0);
});

async function failDraftWrites(page: Page) {
  await page.addInitScript(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('cherry-oj.code-draft.v2:')) throw new DOMException('QuotaExceededError');
      write.call(this, key, value);
    };
  });
}

test('@core automatic readiness updates restore the focused editor even if local saves fail', async ({
  page,
}) => {
  const state = await setup(page);
  await failDraftWrites(page);
  await page.goto('/problems/history-sum');
  await replace(page, '// draft kept in memory');
  await expect(page.getByRole('button', { name: '重试保存' })).toBeVisible();
  await page.getByRole('button', { name: '专注编辑' }).click();
  state.readyLanguages = [];
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('计算两个数的和。')).toBeVisible();
  await expect(page.getByRole('button', { name: '提交', exact: true })).toHaveCount(0);
  await expect(editor(page)).toBeHidden();
  state.readyLanguages = [c, cpp];
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('button', { name: '显示题面' })).toBeVisible();
  await expect(editor(page)).toBeVisible();
  await expect.poll(() => code(page)).toBe('// draft kept in memory');
  expect(state.creates).toBe(0);
});

test('language switches preserve the current draft when local storage fails', async ({ page }) => {
  const state = await setup(page);
  state.readyLanguages = [c, cpp];
  await failDraftWrites(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/problems/history-sum');
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  const cEditor = page.getByRole('textbox', { name: /^C 代码编辑器/ });
  await cEditor.focus();
  await cEditor.press('Control+a');
  await page.keyboard.insertText('// preserve the unsaved draft');
  const prompt = page.getByRole('dialog', { name: '代码还未保存到本机' });
  await page.getByRole('button', { name: /作答语言$/ }).click();
  await page.getByRole('option', { name: 'C++', exact: true }).click();
  await expect(prompt.getByRole('button', { name: '仍然切换' })).toBeVisible();
  await prompt.getByRole('button', { name: '返回编辑' }).click();
  await expect.poll(() => code(page)).toBe('// preserve the unsaved draft');

  await openHistory(page);
  await page.getByRole('button', { name: '切换到 C++', exact: true }).click();
  await expect(prompt).toContainText('C 草稿还未保存');
  await prompt.getByRole('button', { name: '返回编辑' }).click();
  await expect(cEditor).toBeFocused();
  await expect.poll(() => code(page)).toBe('// preserve the unsaved draft');
});

test.describe('touch editor', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });

  test('confirming a load reveals and focuses the touch editor', async ({ page }) => {
    await setup(page);
    await page.goto('/problems/history-sum');
    await openHistory(page);
    await page.getByRole('button', { name: '载入编辑器', exact: true }).click();
    await page.getByRole('button', { name: '确认载入', exact: true }).click();
    await expect(editor(page)).toBeFocused();
    await expect(editor(page)).toContainText('historical attempt');
  });
});

test('filters retain recovery links and keyboard tabs work', async ({ page }) => {
  await setup(page);
  await page.goto(`/problems/history-sum?tab=submissions&submissionId=${submissionId}`);
  await page.getByRole('button', { name: /判定$/ }).click();
  await page.getByRole('option', { name: 'AC · 通过', exact: true }).click();
  await expect(page.getByText('没有符合条件的提交。')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`submissionId=${submissionId}`));
  await expect(page).toHaveURL(/historyVerdict=AC/);
  await page.getByRole('button', { name: '清除筛选' }).click();
  await expect(page.getByRole('button', { name: /WA · 答案错误/ })).toBeVisible();
  await page.getByRole('tab', { name: '提交记录', exact: true }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: '题目描述', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('history remains reachable at zoom and forced colors', async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 640, height: 475 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.goto('/problems/history-sum?tab=submissions');
  await page.getByRole('button', { name: /WA · 答案错误/ }).click();
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toBeVisible();
  await page.getByRole('button', { name: '载入编辑器', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: /^切换到/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'light');
  await page.screenshot({ path: '/tmp/cherry-submission-history-zoom-light.png', fullPage: true });
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '返回提交记录' }).click();
  const entry = page.getByRole('button', { name: /WA · 答案错误/ });
  await entry.focus();
  await expect(entry).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: '/tmp/cherry-submission-history-forced-colors.png',
    fullPage: true,
  });
});

test('a denied source is hidden and can be retried without overwriting code', async ({ page }) => {
  await setup(page);
  await page.route('**/api/submissions/*/source', (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/problem+json',
      headers: { 'X-Request-Id': requestId },
      body: JSON.stringify({
        type: 'urn:cherry-oj:problem:not-found',
        title: '提交不存在',
        status: 404,
        detail: '提交不存在或不属于当前账号。',
        code: 'SUBMISSION_NOT_FOUND',
        instance: `urn:cherry-oj:request:${requestId}`,
        meta: { requestId },
      }),
    }),
  );
  await page.route(`**/api/submissions/${submissionId}`, (route) =>
    success(route, {
      ...row,
      problemTitle: '这是一段用于验证窄屏换行的很长的中文题目名称'.repeat(8),
    }),
  );
  await page.setViewportSize({ width: 320, height: 750 });
  await page.goto(`/problems/history-sum?tab=submissions&historySubmissionId=${submissionId}`);
  await expect(page.getByRole('button', { name: '重试代码' })).toBeVisible();
  await expect(page.getByRole('region', { name: '历史提交结果' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).not.toBeVisible();
  await expect(page.getByRole('button', { name: '载入编辑器', exact: true })).not.toBeVisible();
  await page.unroute('**/api/submissions/*/source');
  await page.getByRole('button', { name: '重试代码' }).click();
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('@core another tab changing the draft invalidates an open load confirmation', async ({
  page,
  context,
}) => {
  await setup(page);
  await page.goto('/problems/history-sum');
  await expect(editor(page)).toBeVisible();
  await replace(page, '// saved draft');
  await expect(page.getByText('已保存到本机', { exact: true })).toBeVisible();
  const other = await context.newPage();
  await setup(other);
  await other.goto('/problems/history-sum');
  await expect(editor(other)).toBeVisible();
  await openHistory(page);
  await page.getByRole('button', { name: '载入编辑器', exact: true }).click();
  await replace(other, '// updated in another tab');
  await expect(other.getByText('已保存到本机', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '确认载入', exact: true })).toBeDisabled();
  await expect(
    page.getByText('草稿已变化或存在多标签冲突，请取消、处理后重新载入。'),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect.poll(() => code(page)).toBe('// saved draft');
  await expect(page.getByRole('button', { name: '查看恢复副本' })).toBeVisible();
  await other.close();
});

// Keep the API boundaries of the real routes: the list has no source, and only
// the selected record is allowed to request source code.
async function manyAttempts(page: Page) {
  const auth = await setup(page);
  const state = {
    pending: false,
    fail: false,
    retired: false,
    queries: [] as URLSearchParams[],
    sources: [] as string[],
  };
  const attempts = Array.from({ length: 23 }, (_, n) => ({
    ...row,
    id: submissionId.slice(0, -3) + String(n).padStart(3, '0'),
    createdAt: new Date(Date.parse(row.createdAt) - n * 1000).toISOString(),
    passedTestcaseCount: n + 1,
    testcaseCount: 25,
  }));
  await page.route('**/api/problems?*', (route) => {
    expect(new URL(route.request().url()).searchParams.get('problemId')).toBe(problemId);
    const items = state.retired
      ? []
      : [
          {
            problemId,
            slug: 'history-sum',
            codeMode: 'ACM',
            title: '求和练习',
            difficulty: 'EASY',
            tags: [],
            allowedLanguages: [cpp],
          },
        ];
    return success(
      route,
      { items },
      { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
    );
  });
  await page.route('**/api/submissions**', (route) => {
    const url = new URL(route.request().url());
    const params = url.searchParams;
    if (url.pathname === '/api/submissions') {
      expect(route.request().headers()['x-expected-user-id']).toBe(userId);
      state.queries.push(params);
      if (state.fail) return route.fulfill({ status: 503, body: 'unavailable' });
      const current = Number(params.get('page') ?? 1);
      const records = attempts
        .slice((current - 1) * 20, current * 20)
        .map((item, i) =>
          !i && state.pending ? { ...item, status: 'JUDGING', verdict: undefined } : item,
        );
      return success(route, records, {
        pagination: { kind: 'page', page: current, size: 20, totalElements: 23, totalPages: 2 },
      });
    }
    const record = attempts.find((item) => url.pathname.split('/')[3] === item.id);
    if (!record) return route.fallback();
    if (url.pathname.endsWith('/source')) {
      state.sources.push(record.id);
      return success(route, {
        submissionId: record.id,
        problemId,
        languageId: 'cpp',
        source: '// attempt ' + record.passedTestcaseCount,
      });
    }
    return success(route, record);
  });
  return { state, auth, attempts };
}

for (const width of [320, 1280]) {
  test('page position, focus, adjacent records and browser back at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    const { state, attempts } = await manyAttempts(page);
    await page.goto('/problems/history-sum');
    await page.getByRole('tab', { name: '提交记录' }).click();
    const entry = page.locator('[data-record-row]').nth(19).getByRole('button');
    await entry.focus();
    await expect(entry).toBeInViewport();
    const y = (await entry.boundingBox())?.y;
    await entry.press('Enter');
    const back = page.getByRole('button', { name: '返回提交记录' });
    await expect(back).toBeFocused();
    await page.goBack();
    await expect(entry).toBeFocused();
    await expect(entry).toBeInViewport();
    await expect
      .poll(async () => Math.round((await entry.boundingBox())?.y ?? -1))
      .toBe(Math.round(y ?? 0));
    await entry.click();
    await page.getByRole('button', { name: '下一条', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('historySubmissionId=' + attempts[20]?.id));
    const source = page.getByRole('textbox', { name: '历史提交代码' });
    await expect(source).toContainText('attempt 21');
    await page.getByRole('button', { name: '上一条', exact: true }).click();
    await expect(source).toContainText('attempt 20');
    await back.click();
    await expect(entry).toBeFocused();
    await expect(entry).toBeInViewport();
    await entry.click();
    await page.getByRole('button', { name: '下一条', exact: true }).click();
    await expect(source).toContainText('attempt 21');
    await page.goBack();
    await expect(entry).toBeFocused();
    await expect(entry).toBeInViewport();
    expect(state.sources.every((id) => id === attempts[19]?.id || id === attempts[20]?.id)).toBe(
      true,
    );
  });
}

for (const path of ['/submissions', '/problems/history-sum?tab=submissions']) {
  test(`narrow history filters keep verdict and language legible on ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await manyAttempts(page);
    await page.goto(path);
    const checkValue = async (text: string) => {
      const label = page.getByRole('button').locator(`span[title="${text}"]`);
      await expect(label).toBeInViewport({ ratio: 1 });
      const fits = await label.evaluate((el) => {
        const box = el.parentElement;
        return box && box.scrollWidth <= box.clientWidth;
      });
      expect(fits, text).toBe(true);
    };
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 700 });
      await checkValue('全部判定');
      await checkValue('全部语言');
    }
    await page.setViewportSize({ width: 320, height: 700 });
    await page.getByRole('button', { name: /全部判定/ }).click();
    await page.getByRole('option', { name: /AC · 通过/ }).click();
    await page.getByRole('button', { name: /全部语言/ }).click();
    await page.getByRole('option', { name: 'C++', exact: true }).click();
    await checkValue('AC · 通过');
    await checkValue('C++');
    await expect(page.getByRole('button', { name: '提交时间' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
}

test.describe('history calendar boundaries', () => {
  test.use({ timezoneId: 'America/Sao_Paulo' });
  test('a missing midnight does not shift the exclusive end into the next day', async ({
    page,
  }) => {
    const { state } = await manyAttempts(page);
    await page.goto('/submissions?historyFrom=2018-11-04&historyTo=2018-11-04');
    await expect
      .poll(() => state.queries.at(-1)?.get('createdBefore'))
      .toBe('2018-11-05T02:00:00.000Z');
    expect(state.queries.at(-1)?.get('createdFrom')).toBe('2018-11-04T03:00:00.000Z');
  });
});

test('the entire PyPy display name fits in the personal history at wide and compact widths', async ({
  page,
}) => {
  const { auth, attempts } = await manyAttempts(page);
  const displayName = 'Python 3 (PyPy)';
  auth.directory.push({ id: 'pypy', displayName });
  attempts[0]!.languageId = 'pypy';
  await page.goto('/submissions');
  const cell = page.getByRole('region', { name: '我的提交记录' }).getByTitle(displayName).first();
  await expect(cell).toBeVisible();
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const size = await cell.evaluate((node) => ({
      clipped: node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight,
      height: node.clientHeight,
      lineHeight: parseFloat(getComputedStyle(node).lineHeight),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }));
    expect(size.clipped, 'language at ' + width).toBe(false);
    expect(size.overflow, 'layout at ' + width).toBe(false);
    if (width >= 1280) expect(size.height).toBeLessThanOrEqual(size.lineHeight + 1);
  }
});

test('@core personal history uses the authenticated API and preserves search and ownership', async ({
  page,
}) => {
  const { state, attempts } = await manyAttempts(page);
  await page.goto('/problems/history-sum');
  await page.getByRole('button', { name: /账号菜单/ }).click();
  await page.getByRole('menuitem', { name: '提交记录' }).click();
  await expect(page.getByRole('region', { name: '我的提交记录' })).toBeVisible();
  const query = page.getByRole('searchbox', { name: '提交时的题名' });
  const boundary = '𠀀'.repeat(100);
  await query.fill(boundary + '和');
  await expect(query).toHaveAccessibleDescription('搜索关键词不能超过 100 个字符。');
  await query.fill(boundary);
  await query.press('Enter');
  await expect.poll(() => state.queries.at(-1)?.get('q')).toBe(boundary);
  await query.fill('求和');
  await query.press('Enter');
  await page.getByRole('button', { name: /全部语言/ }).click();
  await expect(page.getByRole('option', { name: '历史语言', exact: true })).toBeVisible();
  await page.getByRole('option', { name: 'C++', exact: true }).click();
  await page.getByRole('button', { name: '提交时间', exact: true }).click();
  await page.getByLabel('开始日期').fill('2026-09-08');
  await page.getByLabel('结束日期').fill('2026-09-07');
  await expect(page.getByRole('button', { name: '应用' })).toBeDisabled();
  await page.getByLabel('开始日期').fill('2026-09-01');
  await page.getByRole('button', { name: '应用' }).click();
  await expect.poll(() => state.queries.at(-1)?.has('createdBefore')).toBe(true);
  const filters = state.queries.at(-1);
  expect(filters?.get('scope')).toBe('ALL');
  expect(filters?.get('problemId')).toBeNull();
  expect(filters?.get('q')).toBe('求和');
  expect(filters?.get('languageId')).toBe('cpp');
  const range = await page.evaluate(() => [
    new Date(2026, 8, 1).toISOString(),
    new Date(2026, 8, 8).toISOString(),
  ]);
  expect([filters?.get('createdFrom'), filters?.get('createdBefore')]).toEqual(range);
  expect(state.sources).toHaveLength(0);
  const entry = page.locator('[data-record-row]').first().getByRole('button');
  await expect(entry).toHaveAccessibleDescription(/^C\+\+，/);
  await expect(entry.getByText('C++', { exact: true })).toBeVisible();
  await entry.click();
  await expect(page.getByRole('region', { name: '历史提交结果' }).getByText('C++')).toBeVisible();
  await expect(page.getByRole('button', { name: '复制历史代码' })).toBeVisible();
  await expect(page.getByRole('button', { name: '载入编辑器' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '在题目中打开' })).toHaveAttribute(
    'href',
    new RegExp('history-sum.*' + attempts[0]?.id),
  );
  await page.goBack();
  await expect(query).toHaveValue('求和');
  await expect(entry).toBeFocused();
  state.retired = true;
  await entry.click();
  await expect(page.getByText('题目当前不可访问')).toBeVisible();
  await expect(page.getByRole('region', { name: '历史提交结果' }).getByText('C++')).toBeVisible();
  await expect(page.getByRole('link', { name: '在题目中打开' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toContainText('attempt 1');
});

test('history uses the directory for renamed languages without enabling them for editing', async ({
  page,
}) => {
  const state = await setup(page);
  state.directory = [
    { id: 'cpp', displayName: 'C++ 23' },
    ...Array.from({ length: 15 }, (_, i) => ({ id: 'old-' + i, displayName: '历史语言 ' + i })),
  ];
  state.readyLanguages = [c];
  await page.goto('/problems/history-sum?tab=submissions');
  const entry = page.getByRole('button', { name: /WA · 答案错误/ });
  await expect(entry.getByText('C++ 23', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /全部语言/ }).click();
  const search = page.getByRole('searchbox', { name: '搜索语言' });
  await search.fill('old-14');
  await expect(page.getByRole('option', { name: '历史语言 14' })).toBeVisible();
  await search.fill('cpp');
  await page.getByRole('option', { name: 'C++ 23' }).click();
  await expect.poll(() => state.queries.at(-1)).toContain('languageId=cpp');
  await entry.click();
  await expect(
    page.getByRole('region', { name: '历史提交结果' }).getByText('C++ 23'),
  ).toBeVisible();
  await expect(page.getByText('C++ 23 暂不可作答，可以复制历史代码。')).toBeVisible();
  await expect(page.getByRole('button', { name: '载入编辑器' })).toBeDisabled();
});

test('an unavailable directory preserves owned history, filters and the original language id', async ({
  page,
}) => {
  await manyAttempts(page);
  await page.route('**/api/languages', (route) => route.fulfill({ status: 503 }));
  await page.goto('/submissions?historyLanguage=cpp');
  const entry = page.locator('[data-record-row]').first().getByRole('button');
  await expect(entry.getByText('cpp', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /cpp 语言/ })).toBeVisible();
  await entry.click();
  await expect(page.getByRole('region', { name: '历史提交结果' }).getByText('cpp')).toBeVisible();
  await expect(page.getByRole('button', { name: '复制历史代码' })).toBeEnabled();
});

test('a saved result link still reaches the owned source after the problem is withdrawn', async ({
  page,
}) => {
  const { state, attempts } = await manyAttempts(page);
  state.retired = true;
  await page.route('**/api/problems/history-sum', (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/problem+json',
      headers: { 'X-Request-Id': requestId },
      body: JSON.stringify({
        type: 'urn:cherry-oj:problem:not-found',
        title: '题目不存在',
        status: 404,
        code: 'PROBLEM_NOT_FOUND',
        instance: `urn:cherry-oj:request:${requestId}`,
        meta: { requestId },
      }),
    }),
  );
  await page.goto('/problems/history-sum?submissionId=' + attempts[1]?.id);
  const link = page.getByRole('link', { name: '查看本人提交' });
  await expect(link).toBeVisible();
  expect(state.sources).toHaveLength(0);
  await link.click();
  await expect(page.getByRole('textbox', { name: '历史提交代码' })).toContainText('attempt 2');
  await expect(page.getByText('题目当前不可访问')).toBeVisible();
  await expect(page.getByRole('button', { name: '载入编辑器' })).toHaveCount(0);
  expect(state.sources).toEqual([attempts[1]?.id]);
});

test('a completed detail updates the paused list before the next poll', async ({ page }) => {
  const { state } = await manyAttempts(page);
  state.pending = true;
  await page.goto('/problems/history-sum?tab=submissions');
  await page.getByRole('button', { name: '正在判题' }).click();
  await expect(page.getByRole('region', { name: '历史提交结果' })).toContainText('WA');
  await page.getByRole('button', { name: '返回提交记录' }).click();
  await expect(page.locator('[data-record-row]').first()).toContainText('WA');
});

test('the list refreshes unfinished records and keeps known rows through a transient failure', async ({
  page,
}) => {
  const { state } = await manyAttempts(page);
  state.pending = true;
  await page.goto('/problems/history-sum?tab=submissions');
  await expect(page.getByRole('button', { name: '正在判题' })).toBeVisible();
  state.pending = false;
  await expect(page.getByRole('button', { name: '正在判题' })).toHaveCount(0, { timeout: 8000 });
  expect(state.queries.length).toBeGreaterThan(1);
  expect(state.sources).toHaveLength(0);
  state.fail = true;
  await page.getByRole('button', { name: '刷新' }).click();
  await expect(page.getByRole('region', { name: '题目' }).getByRole('alert')).toContainText(
    '仍显示上次加载的记录',
  );
  await expect(page.locator('[data-record-row]')).toHaveCount(20);
  state.fail = false;
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.getByRole('region', { name: '题目' }).getByRole('alert')).toHaveCount(0);
});

test('comparing the history does not replace the draft or submit it', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/problems/history-sum');
  await replace(page, '// keep my draft');
  await openHistory(page);
  await page.getByRole('button', { name: '对比当前代码' }).click();
  const dialog = page.getByRole('dialog', { name: '代码对比' });
  await expect(dialog.locator('.monaco-diff-editor')).toBeVisible();
  await expect(dialog).toContainText('当前草稿');
  await expect(dialog).toContainText('1 处差异');
  await page.setViewportSize({ width: 390, height: 810 });
  await expect(dialog).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('tab', { name: '代码', exact: true }).click();
  await expect.poll(() => code(page)).toBe('// keep my draft');
  expect(state.creates).toBe(0);
});

test('@core one language going offline keeps the unsaved draft until an explicit switch', async ({
  page,
}) => {
  const state = await setup(page);
  state.readyLanguages = [cpp, c];
  await failDraftWrites(page);
  await page.goto('/problems/history-sum');
  await replace(page, '// C++ only');
  await expect(page.getByRole('button', { name: '重试保存' })).toBeVisible();
  state.readyLanguages = [c];
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('C++ 暂不可用，草稿已保留')).toBeVisible();
  await expect(page.getByRole('button', { name: /^(运行|提交)$/ })).toHaveCount(0);
  await page.getByRole('button', { name: /切换作答语言/ }).click();
  await page.getByRole('option', { name: 'C', exact: true }).click();
  const prompt = page.getByRole('dialog', { name: '代码还未保存到本机' });
  await expect(prompt).toContainText('C++ 草稿还未保存');
  await prompt.getByRole('button', { name: '返回编辑' }).click();
  state.readyLanguages = [c, cpp];
  await page.getByRole('button', { name: '刷新可用语言' }).click();
  await expect(editor(page)).toBeVisible();
  await expect.poll(() => code(page)).toBe('// C++ only');
  expect(state.creates).toBe(0);
});
