import { defineConfig } from '@playwright/test';

const baseURL = process.env.CHERRY_LIVE_ORIGIN;
if (!baseURL || !/^http:\/\/cherry-dev-[0-9a-f]{10}\.localhost:\d+$/.test(baseURL)) {
  throw new Error('请从仓库根目录运行 python3 scripts/dev.py check。');
}

// 只在工作区的隔离实例创建账号和提交。凭据不进入 trace 或截图。
export default defineConfig({
  testDir: '.',
  testMatch: ['live-stack.spec.ts', 'judge-node.spec.ts'],
  forbidOnly: true,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: { baseURL, viewport: { width: 1536, height: 1000 }, trace: 'off' },
});
