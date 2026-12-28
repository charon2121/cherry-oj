import { readFile } from 'node:fs/promises';

import type { Locator, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';

import type { ProblemPackageSchema } from '../src/generated/api/types.gen.js';

const requestId = 'req_problem_package_browser_001';
const id = '04d39557-9abf-4c7f-9278-720a72bd3904';
const jobId = '4f0411a7-82ba-4657-a44d-e064facab490';
const timestamp = '2026-12-08T01:00:00Z';

function success(route: Route, data: object, extra: object = {}) {
  return route.fulfill({
    contentType: 'application/json',
    headers: { 'X-Request-Id': requestId },
    json: { data, meta: { requestId, ...extra } },
  });
}

test('an admin can recover a package under another slug and review its rebuilt files', async ({
  page,
  context,
}) => {
  const protocol = await readFile('../../docs/protocols/problem-package.md', 'utf8');
  const source = /```json\n([\s\S]*?)\n```/.exec(protocol)?.[1];
  if (!source) throw new Error('题包协议缺少完整示例');
  const pack = JSON.parse(source) as ProblemPackageSchema;
  const { problem, authoring, testData } = pack;
  if (!testData || !authoring) throw new Error('题包示例必须包含测试数据与生成方案');
  const newSlug = problem.slug + '-restored';
  const originalId = 'f412e389-44a2-45be-adba-e42f53bb909a';
  const originalPackageUrl = `/api/admin/problems/${originalId}/package`;
  const base = '/api/admin/problems/' + id;
  const jobs = base + '/authoring/jobs';
  const requests: { slug: string | null; key: string | undefined }[] = [];
  let reviewed = 0;
  let built = false;
  let saveAttempts = 0;
  let rowVersion = 0;
  const updatedSource = '// imported locally\nint main() {}';

  await page.route('**/api/auth/session', (route) =>
    success(route, {
      authenticated: true,
      user: {
        id,
        username: 'admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        rowVersion: 0,
      },
    }),
  );
  await page.route('**/api/auth/csrf', (route) =>
    success(route, { token: 'csrf-token-for-package-test', headerName: 'X-CSRF-Token' }),
  );
  await page.route('**/api/admin/languages', (route) =>
    success(route, {
      items: [{ id: 'cpp', displayName: 'C++', solutionPrefix: '', updatedAt: timestamp }],
    }),
  );
  await page.route('**/api/admin/problems?**', (route) =>
    success(
      route,
      {
        items: [
          {
            id: originalId,
            slug: problem.slug,
            title: problem.title,
            visibility: 'PUBLIC',
            status: 'ACTIVE',
            difficulty: problem.difficulty,
            hasTestData: true,
            updatedAt: timestamp,
            publishedAt: timestamp,
            rowVersion: 0,
          },
        ],
      },
      { pagination: { kind: 'page', page: 1, size: 20, totalElements: 1, totalPages: 1 } },
    ),
  );
  await page.route('**/api/admin/problems/import/preview', (route) => {
    expect(route.request().postDataBuffer()).toEqual(Buffer.from(source));
    reviewed++;
    return success(route, {
      title: problem.title,
      slug: problem.slug,
      languageIds: ['cpp'],
      sampleCount: problem.samples.length,
      testcaseCount: testData.testcases.length,
      warnings: [],
    });
  });
  await page.route('**/api/admin/problems/import?**', (route) => {
    expect(route.request().postDataBuffer()).toEqual(Buffer.from(source));
    const slug = new URL(route.request().url()).searchParams.get('slug');
    requests.push({ slug, key: route.request().headers()['idempotency-key'] });
    if (slug === newSlug) return success(route, { id, slug });
    return route.fulfill({
      status: 409,
      contentType: 'application/problem+json',
      headers: { 'X-Request-Id': requestId },
      json: {
        title: '标识冲突',
        type: 'urn:cherry-oj:problem:slug-conflict',
        code: 'SLUG_CONFLICT',
        status: 409,
        detail: '题目标识已存在，请为新题另选标识。',
        meta: { requestId },
      },
    });
  });
  await page.route('**' + base, (route) =>
    success(route, {
      id,
      slug: newSlug,
      title: problem.title,
      difficulty: problem.difficulty,
      codeMode: problem.codeMode,
      visibility: 'PRIVATE',
      status: 'ACTIVE',
      tags: problem.tags,
      statementMarkdown: problem.statementMarkdown,
      inputDescriptionMarkdown: problem.inputDescriptionMarkdown,
      outputDescriptionMarkdown: problem.outputDescriptionMarkdown,
      constraintsMarkdown: problem.constraintsMarkdown,
      hintMarkdown: problem.hintMarkdown,
      samples: problem.samples,
      allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: '', judgeTemplate: null }],
      testData: {
        digest: testData.digest,
        testcaseCount: 2,
        totalBytes: 15,
        updatedAt: timestamp,
        manifest: { files: [], totalBytes: 15, testcaseCount: 2 },
      },
      rowVersion,
      createdAt: timestamp,
      updatedAt: timestamp,
      publishedAt: null,
    }),
  );
  await page.route('**' + base + '/publish-check', (route) =>
    success(route, { ready: false, checks: [], languages: [] }),
  );
  await page.route('**' + base + '/limits', (route) =>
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
          unavailableReason: 'NO_CALIBRATION',
        },
      ],
    }),
  );
  await page.route('**' + base + '/package/materials', (route) => {
    if (route.request().method() === 'PUT') {
      expect(route.request().postDataJSON()).toMatchObject({
        rowVersion: 0,
        references: [{ languageId: 'cpp', referenceSource: updatedSource }],
      });
      saveAttempts++;
      if (saveAttempts === 1)
        return route.fulfill({
          status: 503,
          contentType: 'application/problem+json',
          headers: { 'X-Request-Id': requestId },
          json: {
            type: 'urn:cherry-oj:problem:unavailable',
            title: '暂时不可用',
            status: 503,
            code: 'SERVICE_UNAVAILABLE',
            detail: '请重试保存材料。',
            meta: { requestId },
          },
        });
      rowVersion = 1;
    }
    return success(route, {
      rowVersion,
      authoring,
      limitHints: problem.limitHints,
      references: problem.languages.map((lang) => ({
        languageId: lang.id,
        referenceSource: rowVersion ? updatedSource : lang.referenceSource,
      })),
    });
  });
  const actualDigest = 'f'.repeat(64);
  const job = {
    id: jobId,
    kind: 'BUILD',
    status: 'SUCCEEDED',
    stage: 'COMPLETE',
    rowVersion: 1,
    attempt: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    appliedAt: null,
  };
  const detail = {
    job,
    proposal: null,
    errorCode: null,
    reportAvailable: true,
    buildResult: {
      schemaVersion: 1,
      status: 'SUCCEEDED',
      stage: 'EXPORT',
      testDataDigest: actualDigest,
      testcaseCount: 2,
      languages: [{ languageId: 'cpp', status: 'PASSED', verdict: 'AC' }],
    },
  };
  await page.route('**' + jobs, (route) => success(route, { items: built ? [job] : [] }));
  await page.route('**' + jobs + '/' + jobId, (route) => success(route, detail));
  await page.route('**' + base + '/package/rebuild', (route) => {
    expect(route.request().postDataJSON()).toEqual({ rowVersion: 1 });
    expect(route.request().headers()['idempotency-key']).toBeTruthy();
    built = true;
    return success(route, detail);
  });
  await page.route('**' + jobs + '/' + jobId + '/candidate?**', (route) =>
    success(route, {
      testDataDigest: actualDigest,
      names: ['sample', 'negative'],
      ordinal: 1,
      input: '2 3\n',
      output: '5\n',
    }),
  );
  await page.route('**' + jobs + '/' + jobId + '/comparison', (route) =>
    success(route, {
      status: 'DIFFERENT',
      expectedDigest: testData.digest,
      actualDigest,
      changes: [
        {
          name: 'negative',
          expectedOrdinal: 2,
          actualOrdinal: 2,
          inputChanged: false,
          outputChanged: true,
        },
      ],
    }),
  );
  const restoredSource = JSON.stringify({ ...pack, problem: { ...problem, slug: newSlug } });
  async function mockDownload(url: string, slug: string, body: string) {
    await context.route('**' + url, (route) =>
      route.fulfill({
        contentType: 'application/json',
        headers: {
          'content-disposition': 'attachment; filename="' + slug + '.cherry-problem.json"',
        },
        body,
      }),
    );
  }
  async function downloadPackage(
    link: Locator,
    url: string,
    slug: string,
    body: string,
    gesture: 'click' | 'enter',
  ) {
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', url);
    const pending = page.waitForEvent('download');
    if (gesture === 'click') await link.click();
    else await link.press('Enter');
    const download = await pending;
    expect(download.suggestedFilename()).toBe(slug + '.cherry-problem.json');
    const path = await download.path();
    if (!path) throw new Error('未收到题包');
    expect(await readFile(path, 'utf8')).toBe(body);
  }
  await mockDownload(originalPackageUrl, problem.slug, source);
  await mockDownload(base + '/package', newSlug, restoredSource);

  await page.goto('/admin/problems');
  const row = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: problem.title, exact: true }) });
  await downloadPackage(
    row.getByRole('link', { name: `导出「${problem.title}」的题包` }),
    originalPackageUrl,
    problem.slug,
    source,
    'click',
  );
  await expect(page).toHaveURL((url) => url.pathname === '/admin/problems');
  await page.getByRole('button', { name: '导入题包' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('题包文件').setInputFiles({
    name: problem.slug + '.cherry-problem.json',
    mimeType: 'application/json',
    buffer: Buffer.from(source),
  });
  await dialog.getByRole('button', { name: '检查题包' }).press('Enter');
  await expect(dialog.getByText('1 组样例 · 2 个测试点')).toBeVisible();
  await dialog.getByRole('button', { name: '导入为私有题目' }).click();
  await expect(dialog.getByText(/题目标识已存在/)).toBeVisible();
  await dialog.getByRole('textbox', { name: '新题目标识' }).fill(newSlug);
  await dialog.getByRole('button', { name: '导入为私有题目' }).click();
  await expect(page).toHaveURL(new RegExp('/admin/problems/' + id));
  expect(reviewed).toBe(1);
  expect(requests.map((request) => request.slug)).toEqual([problem.slug, newSlug]);
  expect(requests[0]?.key).toBeTruthy();
  expect(requests[1]?.key).toBeTruthy();
  expect(requests[0]?.key).not.toBe(requests[1]?.key);
  const exportItem = page.getByRole('menuitem', { name: '导出题包', exact: true });

  await page.getByRole('button', { name: '更多操作' }).click();
  await expect(exportItem).toBeVisible();
  await exportItem.press('Escape');
  await expect(exportItem).toBeHidden();
  const title = page.getByRole('textbox', { name: '题目标题' });
  // 清空标题会暂停私有题的自动保存，便于核对草稿与已保存快照的边界。
  await title.fill('');
  await page.getByRole('button', { name: '更多操作' }).click();
  await downloadPackage(
    page.getByRole('menuitem', { name: '导出已保存题包', exact: true }),
    base + '/package',
    newSlug,
    restoredSource,
    'enter',
  );
  await expect(title).toHaveValue('');
  await title.fill(problem.title);
  await page.getByRole('button', { name: '更多操作' }).click();
  await expect(exportItem).toBeVisible();
  await exportItem.press('Escape');
  await expect(exportItem).toBeHidden();
  await page.getByRole('button', { name: '更多操作', exact: true }).click();
  await page.getByRole('menuitem', { name: /^自动出题/ }).click();
  const workbench = page.getByRole('dialog', { name: '自动出题' });
  await workbench.getByRole('tab', { name: '出题材料' }).click();
  const reference = workbench.getByRole('textbox', { name: /标准解答/ });
  await expect(reference).toContainText('#include');
  await reference.fill(updatedSource);
  const save = workbench.getByRole('button', { name: '保存材料' });
  await save.click();
  await expect(workbench.getByRole('alert')).toContainText('请重试保存材料');
  await workbench.getByRole('tab', { name: '任务记录' }).click();
  await workbench.getByRole('tab', { name: /出题材料/ }).click();
  await expect(reference).toContainText('// imported locally');
  await save.click();
  await expect(workbench.getByText('出题材料已保存。')).toBeVisible();
  await workbench.getByRole('tab', { name: '生成方案' }).click();
  await expect(workbench.getByRole('textbox', { name: '生成方案 JSON' })).toContainText(
    'generatorSource',
  );
  await workbench.getByRole('button', { name: '从头重建' }).press('Enter');
  await expect(workbench.getByRole('tab', { name: '任务记录' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(workbench.getByLabel('sample.out 原文')).toHaveText('5');
  await expect(workbench.getByText(/未独立验题/)).toHaveCount(0);
  const comparison = workbench.getByRole('region', { name: '测试数据比对' });
  await expect(comparison.getByText('候选与当前数据有差异')).toBeVisible();
  await expect(comparison.getByText(/negative\.out 已变化/)).toBeVisible();
  const fingerprints = comparison.getByRole('button', { name: '查看数据指纹' });
  await expect(fingerprints).toHaveAttribute('aria-expanded', 'false');
  await fingerprints.press('Enter');
  await expect(fingerprints).toHaveAttribute('aria-expanded', 'true');
  await expect(comparison.getByText(testData.digest, { exact: true })).toBeVisible();
  await expect(comparison.getByText(actualDigest, { exact: true })).toBeVisible();
  await fingerprints.press('Space');
  await expect(comparison.getByText(actualDigest, { exact: true })).toBeHidden();
  await expect(fingerprints).toBeFocused();
});
