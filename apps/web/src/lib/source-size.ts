import type { ProblemCodeMode } from '@/generated/api';
import { executionLimits } from '@/generated/execution-limits';

const encoder = new TextEncoder();
export const utf8Size = (text: string) => encoder.encode(text).byteLength;

// UTF-16 长度给出上界，只有可能超出时才按码点扫描。避免为大样例分配字符数组。
export function fitsCodePoints(text: string, limit: number): boolean {
  if (text.length <= limit) return true;
  if (text.length > 2 * limit) return false;
  let count = 0;
  for (let offset = 0; offset < text.length;) {
    if (++count > limit) return false;
    offset += (text.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1;
  }
  return true;
}

export const answerMaxBytes = executionLimits.sourceBytes;
export const prefixMaxBytes = executionLimits.prefixBytes;
export const programMaxBytes = executionLimits.driverBytes;

// CORE 的前缀和作答分别限长，在服务端拼接后至多 320 KiB。
export function referenceSizeError(mode: ProblemCodeMode, source: string): string | undefined {
  if (mode === 'CORE') {
    return utf8Size(source) > answerMaxBytes ? '参考核心代码超过 256 KiB。' : undefined;
  }
  return utf8Size(source) > programMaxBytes ? '参考程序超过 1 MiB。' : undefined;
}
