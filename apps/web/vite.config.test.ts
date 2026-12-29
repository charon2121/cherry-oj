import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { developmentServer } from './vite.config.ts';

let root: string;
let file: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cherry-web-'));
  file = join(root, '.env');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function server(web: number, target: number) {
  return {
    port: web,
    strictPort: true,
    proxy: { '/api': { target: `http://127.0.0.1:${target}`, changeOrigin: true } },
  };
}

it('未提供 .env 时使用契约默认端口，环境变量仅覆盖同名项', () => {
  expect(developmentServer({}, file)).toEqual(server(5174, 9080));
  writeFileSync(
    file,
    `# 本机
DEV_PORT = "15174"  # 页面
CHERRY_SERVER_PORT='19080'
DEV_ORIGIN=http://another.localhost:15174
VITE_PRIVATE_VALUE=must-not-be-exposed
`,
  );
  expect(developmentServer({}, file)).toEqual(server(15174, 19080));
  expect(developmentServer({ DEV_PORT: '15175' }, file)).toEqual(server(15175, 19080));
});

it('指定文件只配单项时不混入终端或根配置，文件缺失时不回退', () => {
  writeFileSync(file, 'DEV_PORT=0');
  const env = {
    CHERRY_CONFIG: join(root, 'other.env'),
    DEV_PORT: '15174',
    CHERRY_SERVER_PORT: '19081',
    CHERRY_WEB_ORIGIN: 'http://cherry.localhost:15174',
  };
  expect(() => developmentServer(env, file)).toThrow(/ENOENT/);
  writeFileSync(env.CHERRY_CONFIG, 'DEV_PORT=15176');
  expect(developmentServer(env, file)).toEqual(server(15176, 9080));
});

it('拒绝非 UTF-8 文件', () => {
  writeFileSync(file, new Uint8Array([0xff]));
  expect(() => developmentServer({}, file)).toThrow(/utf-8/i);
});

it('指定原生节点配置时拒绝启动，避免误用本地默认端口', () => {
  const native = join(root, 'native.env');
  writeFileSync(native, 'NATIVE_NODE_1_ID=judge-a');
  expect(() => developmentServer({ CHERRY_CONFIG: native }, file)).toThrow(/原生节点/);
});

it('脚本已注入端口和来源时无需读取根配置', () => {
  writeFileSync(file, 'DEV_PORT=0');
  const env = {
    DEV_PORT: '15174',
    CHERRY_SERVER_PORT: '19080',
    CHERRY_WEB_ORIGIN: 'http://cherry.localhost:15174',
  };
  expect(developmentServer(env, file)).toEqual(server(15174, 19080));
});

it.each(['', '0', '1023', '65536', '01234', '5e3', '${PORT}', '5174\nDEV_PORT=5174'])(
  '拒绝格式、范围或重复错误的 DEV_PORT=%s',
  (value) => {
    writeFileSync(file, `DEV_PORT=${value}`);
    expect(() => developmentServer({}, file)).toThrow(/DEV_PORT/);
  },
);

it('禁止两个服务占用同一端口，允许取边界值', () => {
  expect(() => developmentServer({ CHERRY_SERVER_PORT: '5174' }, file)).toThrow(/不能相同/);
  expect(developmentServer({ DEV_PORT: '1024', CHERRY_SERVER_PORT: '65535' }, file)).toEqual(
    server(1024, 65535),
  );
});
