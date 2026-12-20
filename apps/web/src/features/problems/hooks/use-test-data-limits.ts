import { useState } from 'react';

import type { AdminProblem, TestData } from '@/generated/api';

import { type LimitReview, reviewDataLimits } from '../lib/test-data-limits';
import type { useProblemCalibration } from './use-problem-calibration';

type Calibration = Pick<
  ReturnType<typeof useProblemCalibration>,
  'isRunning' | 'hasLimitsDraft' | 'fetching' | 'languageLimits'
>;

export function useTestDataLimits(
  problem: AdminProblem,
  calibration: Calibration,
  refresh: () => Promise<void>,
) {
  const [receipt, setReceipt] = useState<{ digest: string; message: string }>();

  async function finish(updated: TestData, review?: LimitReview) {
    setReceipt(undefined);
    await refresh();
    if (review && review.digest !== updated.digest) {
      setReceipt({
        digest: updated.digest,
        message: `已保存 ${updated.testcaseCount} 组测试数据，已沿用运行限制。`,
      });
    }
  }
  const complete = receipt?.digest === problem.testData?.digest;
  const pending = calibration.isRunning || calibration.fetching;
  const hiddenBase =
    calibration.languageLimits?.some((row) => row.limitSource === 'DERIVED') &&
    !calibration.languageLimits.some((row) => row.limitSource === 'BASE');
  const review =
    pending || calibration.hasLimitsDraft
      ? undefined
      : reviewDataLimits(problem, calibration.languageLimits);
  const reason =
    review || problem.visibility !== 'PUBLIC'
      ? undefined
      : pending
        ? '正在核对运行限制…'
        : calibration.hasLimitsDraft
          ? '请先在「运行限制」中处理未保存的限制草稿。'
          : !calibration.languageLimits
            ? '未能读取运行限制，请在「运行限制」中重新加载。'
            : hiddenBase
              ? '当前作答语言中没有推导所用的基准语言。请先在「运行限制」中重新设置基准。'
              : '无法确认全部生效限制。请先设置运行限制，或将题目转为私有后再修改数据。';

  return {
    review,
    reason,
    finish,
    receipt: receipt && {
      complete,
      message: complete ? receipt.message : '测试数据已再次变化，请核对当前数据和运行限制。',
    },
    dismiss: () => setReceipt(undefined),
  };
}

export type TestDataLimits = ReturnType<typeof useTestDataLimits>;
