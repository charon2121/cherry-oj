import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import type {
  AdminProblem,
  CalibrationKind,
  LanguageCalibration,
  ProblemLanguageLimits,
  PublishCheck,
} from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { verdictLabels } from '@/lib/verdict-labels';

import { calibrate, languageLimitsQuery } from '../api/problems-api';
import { problemLimitSource } from '../lib/problem-language-limits';

export type CalibrationLimits = { cpuSeconds: string; memoryMib: string; clockSeconds: string };

export type CalibrationLimitsContext = {
  current: string;
  origin: string;
  impact: string;
  loading: boolean;
  retry: (() => void) | undefined;
};

const defaultLimits: CalibrationLimits = {
  cpuSeconds: '1',
  memoryMib: '256',
  clockSeconds: '',
};

function positiveUnits(value: string, scale: number, label: string): number {
  const entered = Number(value);
  // 预填值来自整数单位。以反向换算后是否等于输入判断，避开小数乘法误差。
  const converted = Math.round(entered * scale);
  if (converted <= 0 || !Number.isSafeInteger(converted) || converted / scale !== entered) {
    throw new Error(`${label}必须是可换算为安全整数的正数。`);
  }
  return converted;
}

function fromEffective(limit: ProblemLanguageLimits | undefined): CalibrationLimits | undefined {
  if (!limit?.limitSource || limit.cpuNs === null || limit.memoryBytes === null) return undefined;
  return {
    cpuSeconds: String(limit.cpuNs / 1_000_000_000),
    memoryMib: String(limit.memoryBytes / 1_048_576),
    clockSeconds: limit.clockNs === null ? '' : String(limit.clockNs / 1_000_000_000),
  };
}

function failedCalibration(result: LanguageCalibration): string {
  if (result.errorMessage === 'TEST_DATA_CHANGED')
    return '标定期间测试数据已更新。请核对当前数据与限制后重试。';
  const verdict = result.benchmarkSummary?.verdict;
  if (verdict === 'SE') return '判题节点未能完成标定。请检查节点状态后重试。';
  if (verdict && verdict !== 'AC')
    return `参考代码判定为${verdictLabels[verdict]}。请检查参考代码、测试数据或限制后重试。`;
  return '这次标定未生效。请核对当前配置后重试。';
}

export function useProblemCalibration(
  problem: AdminProblem,
  publishCheck: PublishCheck | undefined,
  onCalibrated: () => Promise<void>,
) {
  const [references, setReferences] = useState<Record<string, string>>({});
  const [validated, setValidated] = useState<Record<string, string>>({});
  const [calibrationLanguageId, setCalibrationLanguageId] = useState('');
  const [kinds, setKinds] = useState<Record<string, CalibrationKind>>({});
  const [drafts, setDrafts] = useState<Record<string, CalibrationLimits>>({});
  const effective = useQuery(languageLimitsQuery(problem.id, problem.testData !== null));
  const isCore = problem.codeMode === 'CORE';
  const language =
    problem.allowedLanguages.find((item) => item.id === calibrationLanguageId) ??
    problem.allowedLanguages[0];
  if (!language) throw new Error('题目语言配置为空。');
  const languageId = language.id;
  function limitFor(id: string) {
    return !problem.testData || effective.isError
      ? undefined
      : effective.data?.find((item) => item.languageId === id);
  }
  function kindFor(id: string) {
    const limit = limitFor(id);
    const needsOverride =
      limit?.limitSource === 'DERIVED' ||
      limit?.limitSource === 'OVERRIDE' ||
      limit?.unavailableReason === 'NO_LIMIT_MODEL';
    return kinds[id] ?? (needsOverride ? 'OVERRIDE' : 'BASE');
  }
  const currentLimit = limitFor(languageId);
  const effectiveLimits = fromEffective(currentLimit);
  const kind = kindFor(languageId);
  const draftKey = `${languageId}:${kind}`;
  const draft = drafts[draftKey];
  const limits = draft ?? effectiveLimits ?? defaultLimits;
  const readingLimits = problem.testData !== null && effective.isPending;
  const limitsContext: CalibrationLimitsContext = {
    current: effective.isError
      ? '无法读取当前生效限制。'
      : readingLimits
        ? '正在读取当前生效限制…'
        : currentLimit && effectiveLimits
          ? `当前生效限制（${problemLimitSource(currentLimit)}）：CPU ${effectiveLimits.cpuSeconds} 秒 · 内存 ${effectiveLimits.memoryMib} MiB · ${effectiveLimits.clockSeconds ? `墙钟 ${effectiveLimits.clockSeconds} 秒` : '墙钟由判题规则决定'}`
          : `当前生效限制：${currentLimit ? problemLimitSource(currentLimit) : '尚无有效限制'}`,
    origin: draft
      ? '录入值来自本语言、本标定方式的草稿。'
      : effectiveLimits
        ? '录入值按当前生效限制预填，可调整。'
        : '录入值为建议起点，可调整。',
    impact:
      kind === 'BASE'
        ? '成功后将设置本题的基础标定，其他语言可能重新推导。其他语言已有的覆盖标定继续生效。'
        : '成功后将设置本题这门语言的覆盖限制。',
    loading: readingLimits,
    retry: effective.isError ? () => void effective.refetch() : undefined,
  };
  const setLimits = (value: CalibrationLimits) => {
    if (!calibration.isPending) calibration.reset();
    setDrafts((previous) => ({ ...previous, [draftKey]: value }));
  };
  const referenceSource = references[languageId] ?? '';
  const setReferenceSource = (value: string) => {
    if (!calibration.isPending) calibration.reset();
    setReferences((previous) => ({ ...previous, [languageId]: value }));
  };
  const hasReferenceSource = Object.values(references).some((value) => value.trim().length > 0);

  const calibration = useMutation({
    mutationFn: () => {
      return calibrate(problem.id, {
        languageId,
        kind,
        cpuNs: positiveUnits(limits.cpuSeconds, 1_000_000_000, 'CPU 时间限制'),
        memoryBytes: positiveUnits(limits.memoryMib, 1_048_576, '内存限制'),
        clockNs: limits.clockSeconds.trim()
          ? positiveUnits(limits.clockSeconds, 1_000_000_000, '墙钟时间限制')
          : null,
        referenceSource,
      });
    },
    onSuccess: async (result) => {
      if (result.status === 'VALID') {
        setReferences((previous) => ({ ...previous, [result.languageId]: '' }));
        setValidated((previous) => ({ ...previous, [result.languageId]: result.id }));
      }
      await onCalibrated();
      if (result.status === 'VALID') {
        setDrafts((previous) => {
          const updated = { ...previous };
          delete updated[`${result.languageId}:${result.kind}`];
          return updated;
        });
      }
    },
  });

  function selectLanguage(nextLanguageId: string, nextKind?: CalibrationKind) {
    if (calibration.isPending) return;
    if (nextKind && nextKind !== kindFor(nextLanguageId)) {
      setKinds((previous) => ({ ...previous, [nextLanguageId]: nextKind }));
    } else if (nextLanguageId === languageId) return;
    setCalibrationLanguageId(nextLanguageId);
    calibration.reset();
  }

  function setKind(value: CalibrationKind) {
    if (calibration.isPending || value === kind) return;
    setKinds((previous) => ({ ...previous, [languageId]: value }));
    calibration.reset();
  }

  const blockedReason = (unsavedReason: string | undefined) => {
    let calibrationBlocked = unsavedReason;
    if (calibrationBlocked === undefined && !problem.testData)
      calibrationBlocked = '先上传测试数据。';
    if (
      calibrationBlocked === undefined &&
      kind === 'OVERRIDE' &&
      currentLimit?.limitSource === 'BASE'
    )
      calibrationBlocked = '当前语言已有基础标定，请选择基础标定方式。';
    const selectedChecks =
      publishCheck?.languages?.find((item) => item.languageId === languageId)?.checks ??
      publishCheck?.checks;
    const unavailable = selectedChecks?.find(
      (item) => (item.code === 'ONLINE_JUDGE_NODE' || item.code === 'LANGUAGE') && !item.passed,
    );
    if (calibrationBlocked === undefined && unavailable) calibrationBlocked = unavailable.message;
    if (calibrationBlocked === undefined && isCore && !language.judgeTemplate?.trim())
      calibrationBlocked = '先保存这门语言的驱动代码。';
    return calibrationBlocked;
  };

  // 数据替换后，上一轮的成功回执不能盖住新数据的标定入口。
  const result =
    calibration.data?.languageId === languageId &&
    (calibration.data.status === 'FAILED' ||
      calibration.data.testDataDigest === problem.testData?.digest)
      ? calibration.data
      : undefined;
  const failure = result?.status === 'FAILED' ? failedCalibration(result) : undefined;
  return {
    language,
    kind,
    kindFor,
    languageLimits: problem.testData && effective.isSuccess ? effective.data : undefined,
    limits,
    limitsContext,
    referenceSource,
    hasReferenceSource,
    validated,
    isRunning: calibration.isPending,
    resultMessage:
      result?.status === 'VALID' ? '标定已生效。参考源码已从页面内存清除。' : undefined,
    errorMessage: failure
      ? `${failure}参考源码已保留在当前页面。`
      : calibration.isError
        ? apiErrorMessage(calibration.error, '标定失败，请重试。')
        : undefined,
    blockedReason,
    selectLanguage,
    setKind,
    setLimits,
    setReferenceSource,
    run: () => {
      setKinds((previous) => ({ ...previous, [languageId]: kind }));
      setLimits(limits);
      calibration.mutate();
    },
  };
}
