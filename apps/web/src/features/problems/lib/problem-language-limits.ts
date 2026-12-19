import type {
  CalibrationKind,
  PreviousLanguageLimits,
  ProblemLanguageLimits,
} from '@/generated/api';

const sourceLabels: Record<NonNullable<ProblemLanguageLimits['limitSource']>, string> = {
  BASE: '基准',
  OVERRIDE: '单独设置',
  DERIVED: '推导',
};

const unavailableLabels: Record<NonNullable<ProblemLanguageLimits['unavailableReason']>, string> = {
  NO_CALIBRATION: '未设置',
  NO_LIMIT_MODEL: '需要单独设置',
  BASE_LIMIT_MODEL_REMOVED: '需重设基准',
};

export function problemLimitSource(limit: ProblemLanguageLimits): string {
  if (limit.limitSource) {
    if (limit.limitSource === 'DERIVED') {
      if (limit.method === 'MANUAL') return '由手动基准推导';
      if (limit.method === 'BENCHMARK') return '由标定基准推导';
    }
    const source = sourceLabels[limit.limitSource];
    if (limit.method === 'MANUAL') return source + ' · 手动';
    if (limit.method === 'BENCHMARK') return source + ' · 标程标定';
    return source;
  }
  return limit.unavailableReason ? unavailableLabels[limit.unavailableReason] : '尚无有效限制';
}

export type LimitFields = { cpuMs: string; memoryMib: string; clockMs: string };

function memoryMib(bytes: number) {
  // MiB 的分母为 2^20，最多 20 位小数，可无损回填单字节的限制。
  const units = BigInt(bytes);
  const whole = units / 1_048_576n;
  const fraction = ((units % 1_048_576n) * 5n ** 20n)
    .toString()
    .padStart(20, '0')
    .replace(/0+$/, '');
  return fraction ? whole + '.' + fraction : String(whole);
}

export function limitFields(
  limit: ProblemLanguageLimits | PreviousLanguageLimits | undefined,
): LimitFields {
  if (
    !limit ||
    ('limitSource' in limit && !limit.limitSource) ||
    limit.cpuNs === null ||
    limit.memoryBytes === null
  )
    return { cpuMs: '1000', memoryMib: '256', clockMs: '' };
  return {
    cpuMs: String(limit.cpuNs / 1_000_000),
    memoryMib: memoryMib(limit.memoryBytes),
    clockMs: limit.clockNs === null ? '' : String(limit.clockNs / 1_000_000),
  };
}

// 同一行可以同时有新基准的推导结果和旧数据的单独设置。只有编辑原类型时才回填旧值。
export function limitProposal(limit: ProblemLanguageLimits | undefined, kind: CalibrationKind) {
  const previous = limit?.previous?.kind === kind ? limit.previous : undefined;
  const fields = limitFields(previous ?? limit);
  return { previous, fields };
}

export function limitSummary(fields: LimitFields) {
  const clock = fields.clockMs ? fields.clockMs + '\u00a0ms' : '自动';
  return `${fields.cpuMs}\u00a0ms · ${fields.memoryMib}\u00a0MiB · 墙钟\u00a0${clock}`;
}

// 小数按十进制精确换算，避免把不足 1 ns / 1 byte 的输入四舍五入为有效限制。
function positiveUnits(raw: string, scale: number) {
  if (raw.length > 32 || !/^\d+(?:\.\d+)?$/.test(raw.trim())) return null;
  const [integer, decimals = ''] = raw.trim().split('.');
  const value = BigInt((integer ?? '') + decimals) * BigInt(scale);
  const divisor = 10n ** BigInt(decimals.length);
  if (value % divisor !== 0n) return null;
  const converted = Number(value / divisor);
  return converted > 0 && Number.isSafeInteger(converted) ? converted : null;
}

export function parseLimits(fields: LimitFields) {
  const cpuNs = positiveUnits(fields.cpuMs, 1_000_000);
  const memoryBytes = positiveUnits(fields.memoryMib, 1_048_576);
  const clockNs = fields.clockMs.trim() ? positiveUnits(fields.clockMs, 1_000_000) : null;
  const errors = {
    cpuMs: !cpuNs ? '请输入正数，精确到纳秒' : undefined,
    memoryMib: !memoryBytes ? '请输入能换算为整字节的正数' : undefined,
    clockMs: fields.clockMs.trim() && !clockNs ? '请输入正数或留空' : undefined,
  };
  return {
    errors,
    values: cpuNs && memoryBytes && !errors.clockMs ? { cpuNs, memoryBytes, clockNs } : null,
  };
}
