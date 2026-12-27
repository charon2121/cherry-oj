import { describe, expect, it } from 'vitest';

import { cropFrame, panFrame, readAvatar } from './avatar-crop';

describe('头像取景', () => {
  const photo = { width: 1200, height: 800 };

  it('横图和竖图默认居中且完全填满正方形', () => {
    expect(cropFrame(photo, 100)).toEqual({ x: 200, y: 0, side: 800 });
    expect(cropFrame({ width: 800, height: 1200 }, 100)).toEqual({ x: 0, y: 200, side: 800 });
  });

  it('拖动与显示尺寸无关，放大后保留移动后的中心', () => {
    const moved = panFrame(photo, cropFrame(photo, 100), 0.125, -0.3);
    expect(moved).toEqual({ x: 100, y: 0, side: 800 });
    expect(cropFrame(photo, 200, moved)).toEqual({ x: 300, y: 200, side: 400 });
  });

  it('拖到边界再缩小，四边都不留白', () => {
    const start = cropFrame(photo, 400);
    const topRight = panFrame(photo, start, -10, 10);
    expect(topRight).toEqual({ x: 1000, y: 0, side: 200 });
    expect(cropFrame(photo, 100, topRight)).toEqual({ x: 400, y: 0, side: 800 });
    const bottomLeft = panFrame(photo, start, 10, -10);
    expect(bottomLeft).toEqual({ x: 0, y: 600, side: 200 });
    expect(cropFrame(photo, 100, bottomLeft)).toEqual({ x: 0, y: 0, side: 800 });
  });

  it('不解码上传的 SVG 或过大的本地文件', async () => {
    const svg = new File(['<svg/>'], 'icon.svg', { type: 'image/svg+xml' });
    await expect(readAvatar(svg)).rejects.toThrow('PNG');
    const oversized = new File([], 'big.png', { type: 'image/png' });
    Object.defineProperty(oversized, 'size', { value: 10 * 1024 * 1024 + 1 });
    await expect(readAvatar(oversized)).rejects.toThrow('10 MiB');
  });
});
