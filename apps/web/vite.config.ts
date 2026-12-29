/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 端口的唯一来源是仓库根目录的 ports.env；同名环境变量优先。
function readPorts(): Record<string, string> {
  const ports: Record<string, string> = {};
  const file = fileURLToPath(new URL('../../ports.env', import.meta.url));
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*(CHERRY_\w+)\s*=\s*(\d+)\s*$/.exec(line);
    if (match?.[1] && match[2]) ports[match[1]] = process.env[match[1]] ?? match[2];
  }
  return ports;
}
const ports = readPorts();

function monacoGroup(name: string, path: string) {
  return { name: 'monaco-' + name, test: new RegExp('/monaco-editor/esm/vs/' + path) };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    {
      name: 'cherry-refresh-dependencies',
      configureServer(server) {
        if (server.config.server.middlewareMode) return;
        const lockfile = resolve(server.config.root, 'package-lock.json');
        // 依赖被替换后，增量预打包仍会读取已卸载的模块，使新入口持续返回 504。
        server.watcher.on('change', (file) => {
          if (resolve(file) !== lockfile) return;
          void server.restart(true).catch((error: unknown) => {
            server.config.logger.error(`刷新开发依赖失败，${String(error)}`);
          });
        });
      },
    },
    {
      name: 'cherry-local-origin',
      configureServer(server) {
        const trustedOrigin = process.env.CHERRY_WEB_ORIGIN;
        server.middlewares.use((request, response, next) => {
          const path = request.url ?? '/';
          const port = request.socket.localPort;
          const origin = `http://cherry.localhost:${port}`;
          if (
            !port ||
            (trustedOrigin && trustedOrigin !== origin) ||
            request.method !== 'GET' ||
            !request.headers.accept?.includes('text/html') ||
            !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(request.headers.host ?? '') ||
            !path.startsWith('/') ||
            /^\/api(?:[/?]|$)/.test(path)
          ) {
            next();
            return;
          }
          // Redirect before the SPA loads so cookies and writes use the server's trusted origin.
          response.writeHead(307, { Location: `${origin}${path}` }).end();
        });
      },
    },
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // 先归组入口的静态依赖，避免共享的预加载助手随 Monaco 分包被首屏引入。
            {
              name: 'framework',
              tags: ['$initial'],
              test: /\/node_modules\/(?:react-dom|@tanstack)\//,
            },
            {
              name: 'aria',
              tags: ['$initial'],
              test: /\/node_modules\/(?:react-aria|react-stately|react-aria-components)\//,
            },
            { name: 'bootstrap', tags: ['$initial'] },
            { name: 'codemirror', test: /\/node_modules\/codemirror\// },
            { name: 'tiptap', test: /\/node_modules\/(?:prosemirror-|@tiptap\/core\/)/ },
            // 分组默认包含传递依赖。先匹配 Monaco 底层模块，避免分包之间循环初始化。
            monacoGroup('common', 'base/common/'),
            monacoGroup('browser', 'base/browser/'),
            monacoGroup('platform', 'platform/'),
            monacoGroup('model', 'editor/common/model/'),
            monacoGroup('editor', 'editor/common/'),
            monacoGroup('view', 'editor/browser/view'),
            monacoGroup('widget', 'editor/browser/'),
            monacoGroup('actions', 'editor/contrib/'),
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: Number(ports.CHERRY_WEB_PORT),
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${ports.CHERRY_SERVER_PORT}`,
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'jsdom',
    // Node 26 的同名全局属性会阻止 Vitest 注入 jsdom 的 localStorage 和 sessionStorage。
    execArgv: ['--no-experimental-webstorage'],
    environmentOptions: {
      jsdom: { url: 'http://localhost/' },
    },
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
  },
});
