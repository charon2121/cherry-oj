import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';

import { server } from './mocks/server';

beforeAll(() => {
  // jsdom 不提供文字范围的几何信息，CodeMirror 的异步行高测量需要这两个接口。
  if (typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = () => document.body.getClientRects();
  }
  if (typeof Range.prototype.getBoundingClientRect !== 'function') {
    Range.prototype.getBoundingClientRect = () => new DOMRect();
  }
  // React Aria 依靠浏览器的尺寸观察与滚动 API。实际布局由 Playwright 验证。
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (typeof Element.prototype.getAnimations !== 'function')
    Element.prototype.getAnimations = () => [];
  if (typeof HTMLElement.prototype.scrollIntoView !== 'function')
    HTMLElement.prototype.scrollIntoView = () => {};
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});
