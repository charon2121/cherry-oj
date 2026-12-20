import type { ProblemCodeMode } from '@/generated/api';

const encoder = new TextEncoder();
export const utf8Size = (text: string) => encoder.encode(text).byteLength;

export const answerMaxBytes = 256 * 1024;
export const prefixMaxBytes = 64 * 1024;
export const programMaxBytes = 1024 * 1024;

// CORE 的前缀和作答分别限长，在服务端拼接后至多 320 KiB。
export function referenceSizeError(mode: ProblemCodeMode, source: string): string | undefined {
  if (mode === 'CORE') {
    return utf8Size(source) > answerMaxBytes ? '参考核心代码超过 256 KiB。' : undefined;
  }
  return utf8Size(source) > programMaxBytes ? '参考程序超过 1 MiB。' : undefined;
}
