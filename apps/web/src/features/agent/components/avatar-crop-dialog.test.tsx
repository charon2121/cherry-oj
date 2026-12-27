import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import { AvatarUpload } from './avatar-crop-dialog';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('裁剪预览支持方向键，取消不写入，可重新选择同一文件并确认', async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  const drawImage = vi.fn();
  const arc = vi.fn();
  const image = { width: 800, height: 600, close };
  const file = new File(['original'], 'photo.jpg', { type: 'image/jpeg' });
  const output = new Blob(['crop'], { type: 'image/png' });
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    canvas: { width: 512 },
    clearRect: vi.fn(),
    save: vi.fn(),
    beginPath: vi.fn(),
    arc,
    clip: vi.fn(),
    restore: vi.fn(),
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) =>
    callback(output),
  );
  const crop = vi.fn();
  render(<AvatarUpload disabled={false} onCrop={crop} />);
  const input = screen.getByLabelText('上传头像');
  await user.upload(input, file);
  const canvas = await screen.findByLabelText('移动头像');
  expect(arc).toHaveBeenCalledWith(256, 256, 256, 0, Math.PI * 2);
  expect(drawImage).toHaveBeenLastCalledWith(image, 100, 0, 600, 600, 0, 0, 512, 512);
  canvas.focus();
  await user.keyboard('{ArrowRight}');
  expect(drawImage).toHaveBeenLastCalledWith(image, 94, 0, 600, 600, 0, 0, 512, 512);
  await user.click(screen.getByRole('button', { name: '取消' }));
  expect(crop).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
  await user.upload(input, file);
  await screen.findByRole('slider', { name: /缩放/ });
  await user.click(screen.getByRole('button', { name: '确认裁剪' }));
  expect(crop).toHaveBeenCalledWith(output);
  expect(close).toHaveBeenCalledTimes(2);
});
