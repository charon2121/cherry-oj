/// <reference types="vitest/config" />
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import schema from '../../contracts/runtime-config.schema.json' with { type: 'json' };

type PortName = 'DEV_PORT' | 'CHERRY_SERVER_PORT';

// 只读取分开开发需要的两个端口，不展开表达式，也不把根目录配置交给 Vite 注入客户端。
function readPorts(file: string) {
  const ports: Partial<Record<PortName, string>> = {};
  const content = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
  for (const line of content.split(/\r?\n/)) {
    const key = /^\s*(\w+)\b/.exec(line)?.[1];
    if (key?.startsWith('NATIVE_NODE_')) throw new Error('原生节点配置不能用于本地 Web 开发');
    if (key !== 'DEV_PORT' && key !== 'CHERRY_SERVER_PORT') continue;
    const match = /^\s*\w+\s*=\s*(["']?)(\d+)\1(?:\s+#.*)?\s*$/.exec(line);
    if (!match?.[2] || key in ports) throw new Error(`${key} 端口格式错误或重复`);
    ports[key] = match[2];
  }
  return ports;
}

function portOverrides(env: NodeJS.ProcessEnv, defaultFile: string) {
  if (env.CHERRY_CONFIG !== undefined) return readPorts(env.CHERRY_CONFIG);
  // dev-web.sh 已验证并注入两个端口，不能再混入根目录的开发配置。
  const { DEV_PORT, CHERRY_SERVER_PORT } = env;
  if (DEV_PORT !== undefined && CHERRY_SERVER_PORT !== undefined)
    return { DEV_PORT, CHERRY_SERVER_PORT };
  const ports = lstatSync(defaultFile, { throwIfNoEntry: false }) ? readPorts(defaultFile) : {};
  return {
    DEV_PORT: DEV_PORT ?? ports.DEV_PORT,
    CHERRY_SERVER_PORT: CHERRY_SERVER_PORT ?? ports.CHERRY_SERVER_PORT,
  };
}

export function developmentServer(env: NodeJS.ProcessEnv, defaultFile: string) {
  const ports = portOverrides(env, defaultFile);
  function port(key: PortName) {
    const value = ports[key];
    if (value === undefined) return schema.properties.server.properties[key].default;
    const number = Number(value);
    const { minimum, maximum } = schema.$defs.localPort;
    if (!/^[1-9]\d*$/.test(value) || number < minimum || number > maximum) {
      throw new Error(`${key} 必须是 ${minimum}–${maximum} 之间的十进制端口`);
    }
    return number;
  }
  const web = port('DEV_PORT');
  const server = port('CHERRY_SERVER_PORT');
  if (web === server) throw new Error('DEV_PORT 和 CHERRY_SERVER_PORT 不能相同');
  return {
    port: web,
    strictPort: true,
    proxy: { '/api': { target: `http://127.0.0.1:${server}`, changeOrigin: true } },
  };
}

function monacoGroup(name: string, path: string) {
  return { name: 'monaco-' + name, test: new RegExp('/monaco-editor/esm/vs/' + path) };
}

// https://vite.dev/config/
export default defineConfig({
  envDir: false,
  envPrefix: [],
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
      config(_, { command, mode, isPreview }) {
        if (command !== 'serve' || isPreview || mode === 'test' || process.env.VITEST) return;
        const file = resolve(import.meta.dirname, '../../.env');
        return { server: developmentServer(process.env, file) };
      },
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const path = request.url ?? '/';
          const port = request.socket.localPort;
          const origin = `http://cherry.localhost:${port}`;
          if (
            !port ||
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
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  test: {
    environment: 'jsdom',
    // Node 26 的同名全局属性会阻止 Vitest 注入 jsdom 的 localStorage 和 sessionStorage。
    execArgv: ['--no-experimental-webstorage'],
    environmentOptions: {
      jsdom: { url: 'http://localhost/' },
    },
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'vite.config.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
  },
});
