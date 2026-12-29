import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';
import { createServer } from 'vite';

test('development page aliases redirect to the configured web origin with the same path and query', async ({
  request,
}, testInfo) => {
  const vite = await createServer({
    mode: 'test',
    cacheDir: testInfo.outputPath('vite-cache'),
    server: { host: '127.0.0.1', port: 0, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    await vite.listen();
    const address = vite.httpServer?.address();
    if (!address || typeof address === 'string') throw new Error('Expected a Vite TCP listener');
    const { port } = address;
    const path = '/login?returnTo=%2Fadmin%2Fproblems';
    const url = `http://127.0.0.1:${port}${path}`;
    for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
      const response = await request.get(url, {
        headers: { Host: `${hostname}:${port}`, Accept: 'text/html' },
        maxRedirects: 0,
      });
      expect(response.status()).toBe(307);
      expect(response.headers().location).toBe(`http://cherry.localhost:${port}${path}`);
    }

    const canonical = await request.get(url, {
      headers: { Host: `cherry.localhost:${port}`, Accept: 'text/html' },
      maxRedirects: 0,
    });
    expect(canonical.status()).toBe(200);
  } finally {
    await vite.close();
  }
});

test('the development app mounts before and after a dependency change', async ({
  page,
}, testInfo) => {
  // 与常驻开发服务器隔离，但保留真实的依赖发现、预打包和浏览器模块加载。
  const vite = await createServer({
    mode: 'test',
    cacheDir: testInfo.outputPath('vite-cache'),
    server: { host: '127.0.0.1', port: 0, ws: false, watch: null },
  });
  try {
    await vite.listen();
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    page.on('response', (response) => {
      if (response.request().resourceType() === 'script' && response.status() >= 400)
        failures.push(`${response.status()} ${response.url()}`);
    });
    await page.route(
      (url) => url.pathname.startsWith('/api/'),
      (route) => route.fulfill({ status: 503 }),
    );

    async function openHome() {
      const address = vite.httpServer?.address();
      if (!address || typeof address === 'string') throw new Error('Expected a Vite TCP listener');
      await page.goto(`http://cherry.localhost:${address.port}/`);
      await expect(page.getByRole('searchbox', { name: '题目标题或标识' })).toBeVisible();
      expect(failures).toEqual([]);
    }

    await openHome();
    // 只通知本测试的监听器，避免改写仓库锁文件或重启开发者的服务。
    const previous = vite.httpServer;
    vite.watcher.emit('change', resolve(vite.config.root, 'package-lock.json'));
    await expect.poll(() => vite.httpServer !== previous && vite.httpServer?.listening).toBe(true);
    await openHome();
  } finally {
    await vite.close();
  }
});
