type ImageSize = Pick<ImageBitmap, 'width' | 'height'>;
type Frame = { x: number; y: number; side: number };

function clamp(value: number, max: number) {
  return Math.max(0, Math.min(value, max));
}

// 取景框始终使用原图坐标。缩放时以当前选区的中心为锚，触边时优先填满画布。
export function cropFrame(image: ImageSize, zoom: number, from?: Frame): Frame {
  const side = Math.min(image.width, image.height) * (100 / zoom);
  const x = from ? from.x + (from.side - side) / 2 : (image.width - side) / 2;
  const y = from ? from.y + (from.side - side) / 2 : (image.height - side) / 2;
  return { x: clamp(x, image.width - side), y: clamp(y, image.height - side), side };
}

export function panFrame(image: ImageSize, { x, y, side }: Frame, dx: number, dy: number): Frame {
  return {
    x: clamp(x - dx * side, image.width - side),
    y: clamp(y - dy * side, image.height - side),
    side,
  };
}

export const avatarImageTypes = ['image/png', 'image/jpeg', 'image/webp'];

export async function readAvatar(file: File) {
  if (file.size > 10 * 1024 * 1024) throw new Error('请选择 10 MiB 以内的图片。');
  if (!avatarImageTypes.includes(file.type)) throw new Error('请选择 PNG、JPEG 或 WebP 图片。');
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error('无法读取图片，请选择其他文件。');
  }
  if (image.width * image.height > 32_000_000) {
    image.close();
    throw new Error('图片分辨率过高，请选择 3200 万像素以内的图片。');
  }
  return image;
}
