import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { expect, test } from '@playwright/test';

import { themeRegistry, themeStorageKey } from '../src/lib/theme/preferences.js';
import { button, createProblem, login, uploadCases } from './live-actions.js';

// 限制故障注入范围。项目名来自浏览器地址，容器还必须属于本次临时工作目录。
function isolatedJudge(origin: string, zip: string) {
  const project = new URL(origin).hostname.split('.')[0];
  const home = dirname(realpathSync(zip));
  const trial = realpathSync(join(home, '../..'));
  const root = dirname(trial);
  if (
    !project ||
    !/^cherry-dev-[0-9a-f]{10}$/.test(project) ||
    dirname(root) !== realpathSync(tmpdir()) ||
    !basename(root).startsWith('cherry-recovery-') ||
    home !== join(root, 'trial/.local/dev')
  )
    throw new Error('节点测试仅允许在 e2e.py 创建的临时环境中运行');
  const docker = (...args: string[]) =>
    execFileSync('docker', args, { encoding: 'utf8', timeout: 30_000 }).trim();
  const id = docker('inspect', '--format', '{{.Id}}', project + '-judge-1');
  const directory = docker(
    'inspect',
    '--format',
    '{{index .Config.Labels "com.docker.compose.project.working_dir"}}',
    id,
  );
  if (realpathSync(directory) !== trial) throw new Error('判题节点不属于本次测试');
  return {
    password: readFileSync(join(home, 'admin-password'), 'utf8').trim(),
    stop: () => docker('stop', id),
    start: () => docker('start', id),
  };
}

test('判题节点离线时暂停标定，恢复后允许继续', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const zip = process.env.CHERRY_LIVE_ZIP;
  if (!baseURL || !zip) throw new Error('请运行 python3 scripts/e2e.py --judge-node-ui');
  const judge = isolatedJudge(baseURL, zip);
  const admin = await login(page, 'admin', judge.password);
  expect(admin.role).toBe('ADMIN');
  await createProblem(page, '判题节点恢复', 'judge-recovery');
  await uploadCases(page, zip);
  const limits = page.getByRole('region', { name: '运行限制', exact: true });
  await limits.getByLabel('CPU 时间').fill('1000');
  await limits.getByLabel('内存').fill('256');
  await button(limits, '保存限制').click();
  await expect(limits.getByText('运行限制已保存')).toBeVisible();
  await button(limits, '用标程标定').click();
  const calibrate = page.getByRole('button', { name: '运行参考程序标定', exact: true });
  const reference = page.getByRole('textbox', { name: 'C++ 参考程序编辑器' });
  const offline = page.getByRole('status').filter({ hasText: '没有在线节点支持该语言。' });
  const source = 'int main() { return 0; }';
  await reference.click();
  await page.keyboard.insertText(source);
  await expect(calibrate).toBeEnabled({ timeout: 20_000 });
  try {
    judge.stop();
    await expect(offline).toBeVisible({ timeout: 60_000 });
    await expect(calibrate).toBeDisabled();
    for (const theme of themeRegistry) {
      await page.evaluate(({ key, id }) => localStorage.setItem(key, id), {
        key: themeStorageKey,
        id: theme.id,
      });
      await page.reload();
      await button(limits, '用标程标定').click();
      await reference.click();
      await page.keyboard.insertText(source);
      await expect(calibrate).toBeDisabled();
      await expect(offline).toBeVisible();
      await calibrate.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath(`offline-${theme.id}.png`),
        fullPage: true,
      });
      await page.setViewportSize({ width: 320, height: 900 });
      await expect(offline).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320,
      );
      await page.screenshot({
        path: testInfo.outputPath(`narrow-${theme.id}.png`),
        fullPage: true,
      });
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    await page.evaluate(() => (document.documentElement.style.zoom = '2'));
    await expect(offline).toBeVisible();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
    await page.screenshot({ path: testInfo.outputPath('forced-colors-zoom.png'), fullPage: true });
    await page.evaluate(() => (document.documentElement.style.zoom = '1'));
    await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' });
  } finally {
    judge.start();
  }
  await expect(offline).toHaveCount(0, { timeout: 20_000 });
  await expect(calibrate).toBeEnabled();
});
