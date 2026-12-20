import { answerMaxBytes, utf8Size } from './source-size';

/** 运行与正式提交共用同一份作答，按 UTF-8 字节数校验。 */
export function answerSourceError(source: string): string | undefined {
  if (utf8Size(source) > answerMaxBytes) {
    return '代码超过 256 KiB，请缩减后重试。';
  }
  if (!source.trim()) return '请先编写代码。';
  return undefined;
}
