/** 运行与正式提交共用同一份作答，按 UTF-8 字节数校验。 */
export function answerSourceError(source: string): string | undefined {
  if (new TextEncoder().encode(source).length > 256 * 1024) {
    return '代码超过 256 KiB，请缩减后重试。';
  }
  if (!source.trim()) return '请先编写代码。';
  return undefined;
}
