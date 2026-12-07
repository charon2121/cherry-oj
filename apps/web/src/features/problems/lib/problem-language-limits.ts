import type { ProblemLanguageLimits } from '@/generated/api';

const sourceLabels: Record<NonNullable<ProblemLanguageLimits['limitSource']>, string> = {
  BASE: '基础标定',
  OVERRIDE: '覆盖标定',
  DERIVED: '推导',
};

const unavailableLabels: Record<NonNullable<ProblemLanguageLimits['unavailableReason']>, string> = {
  NO_CALIBRATION: '尚未标定',
  NO_LIMIT_MODEL: '需要覆盖标定',
  BASE_LIMIT_MODEL_REMOVED: '需要重新基础标定',
};

export function problemLimitSource(limit: ProblemLanguageLimits): string {
  if (limit.limitSource) return sourceLabels[limit.limitSource];
  return limit.unavailableReason ? unavailableLabels[limit.unavailableReason] : '尚无有效限制';
}
