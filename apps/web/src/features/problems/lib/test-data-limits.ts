import { canBeLimitBase } from '@/features/languages/language';
import type { AdminProblem, PreviousLanguageLimits, ProblemLanguageLimits } from '@/generated/api';

export type ReviewedLimit = PreviousLanguageLimits & {
  languageId: string;
  displayName: string;
  calibrationId: string;
};

export type LimitReview = {
  problemId: string;
  digest: string;
  direct: ReviewedLimit[];
  derived: string[];
};

// 只确认本次修改前实际生效的直接记录。推导值依赖新数据的 I/O 大小，不能抄为覆盖。
export function reviewDataLimits(
  problem: AdminProblem,
  limits: ProblemLanguageLimits[] | undefined,
): LimitReview | undefined {
  if (
    problem.visibility !== 'PUBLIC' ||
    problem.status !== 'ACTIVE' ||
    !problem.testData ||
    !limits ||
    limits.length !== problem.allowedLanguages.length
  )
    return;

  const direct: ReviewedLimit[] = [];
  const base = limits.find((row) => row.limitSource === 'BASE');
  const derived: string[] = [];
  for (const { id, displayName } of problem.allowedLanguages) {
    const row = limits.find((item) => item.languageId === id);
    if (!row) return;
    const { limitSource: kind, method, calibrationId, cpuNs, memoryBytes, clockNs } = row;
    if (!kind) {
      if (!row.unavailableReason || calibrationId || method || cpuNs || memoryBytes || clockNs)
        return;
      continue;
    }
    if (!method || !calibrationId || !cpuNs || !memoryBytes || row.unavailableReason) return;
    if (kind === 'DERIVED') {
      if (!base || calibrationId !== base.calibrationId || method !== base.method) return;
      derived.push(id);
      continue;
    }
    if (
      calibrationId !== calibrationId.toLowerCase() ||
      direct.some((item) => item.calibrationId === calibrationId) ||
      (kind === 'BASE' && (!canBeLimitBase(id) || row !== base))
    )
      return;
    direct.push({
      languageId: id,
      displayName,
      calibrationId,
      kind,
      method,
      cpuNs,
      memoryBytes,
      clockNs,
    });
  }
  if (!direct.length || direct.length > 32) return;
  return {
    problemId: problem.id,
    digest: problem.testData.digest,
    direct,
    derived,
  };
}
