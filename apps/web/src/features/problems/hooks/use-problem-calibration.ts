import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { useAdminId } from '@/features/auth/lib/admin-id';
import { canBeLimitBase } from '@/features/languages/language';
import type {
  AdminProblem,
  CalibrationKind,
  LanguageCalibration,
  ProblemLanguageLimits,
  PublishCheck,
  SetProblemLimitsRequest,
} from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { verdictLabels } from '@/lib/verdict-labels';

import {
  calibrate,
  languageLimitsQuery,
  revokeCalibrationOverride,
  setProblemLimits,
} from '../api/problems-api';
import {
  type LimitFields,
  limitFields,
  limitProposal,
  limitSummary,
  parseLimits,
} from '../lib/problem-language-limits';

type OverrideTarget = {
  languageId: string;
  calibrationId: string;
  testDataDigest: string;
  displayName: string;
  summary: string;
};

type LimitDraft = {
  fields: LimitFields;
  testDataDigest: string;
  expectedCalibrationId: string | null;
  languageId: string;
  kind: CalibrationKind;
};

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
  const [selection, setSelection] = useState<{ id: string; kind: CalibrationKind }>();
  const [benchmark, setBenchmark] = useState(false);
  const expectedUserId = useAdminId();
  const [drafts, setDrafts] = useState<Record<string, LimitDraft>>({});
  const effective = useQuery(languageLimitsQuery(problem));
  const isCore = problem.codeMode === 'CORE';
  const languageLimits: ProblemLanguageLimits[] | undefined =
    problem.testData && effective.isSuccess ? effective.data : undefined;
  const base = languageLimits?.find((item) => item.limitSource === 'BASE');
  const baseId = base?.languageId;
  // 基准语言可以从作答入口移除，此时仅推导行仍携带基准编号。
  const baseRecordId =
    base?.calibrationId ??
    languageLimits?.find((item) => item.limitSource === 'DERIVED')?.calibrationId;
  const findLanguage = (id?: string) => problem.allowedLanguages.find((item) => item.id === id);
  const baseLanguage =
    findLanguage(baseId) ??
    findLanguage(
      languageLimits?.find(
        (item) => item.previous?.kind === 'BASE' && canBeLimitBase(item.languageId),
      )?.languageId,
    ) ??
    problem.allowedLanguages.find(
      ({ id }) => canBeLimitBase(id) && limitFor(id)?.previous?.kind !== 'OVERRIDE',
    ) ??
    problem.allowedLanguages.find(({ id }) => canBeLimitBase(id)) ??
    problem.allowedLanguages[0];
  if (!baseLanguage) throw new Error('题目语言配置为空。');
  const selected = findLanguage(selection?.id);
  const language = selected ?? baseLanguage;
  const languageId = language.id;
  function limitFor(id: string) {
    return languageLimits?.find((item) => item.languageId === id);
  }
  function kindFor(id: string): CalibrationKind {
    const limit = limitFor(id);
    return !canBeLimitBase(id) ||
      limit?.limitSource === 'DERIVED' ||
      limit?.limitSource === 'OVERRIDE' ||
      limit?.previous?.kind === 'OVERRIDE' ||
      limit?.unavailableReason === 'NO_LIMIT_MODEL'
      ? 'OVERRIDE'
      : 'BASE';
  }
  const currentLimit = limitFor(languageId);
  const kind = selected && selection ? selection.kind : kindFor(languageId);
  const draftKey = languageId + ':' + kind;
  const draft = drafts[draftKey];
  const { fields: original, previous } = limitProposal(currentLimit, kind);
  const limits = draft?.fields ?? original;
  const { values, errors } = parseLimits(limits);
  const unchanged = !draft && currentLimit?.limitSource === kind;
  const readingLimits = problem.testData !== null && effective.isPending;
  const stale =
    !!draft &&
    !!currentLimit &&
    (draft.testDataDigest !== problem.testData?.digest ||
      draft.expectedCalibrationId !== currentLimit.calibrationId);
  function clearDraft(key: string) {
    setDrafts((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }
  const setLimits = (fields: LimitFields) => {
    if (!currentLimit || !problem.testData || isRunning) return;
    resetResult();
    const matchesOriginal =
      fields.cpuMs === original.cpuMs &&
      fields.memoryMib === original.memoryMib &&
      fields.clockMs === original.clockMs;
    if (matchesOriginal && !stale) return clearDraft(draftKey);
    const baseline = draft ?? {
      languageId,
      kind,
      testDataDigest: problem.testData.digest,
      expectedCalibrationId: currentLimit.calibrationId,
    };
    setDrafts((previous) => ({ ...previous, [draftKey]: { ...baseline, fields } }));
  };
  const referenceSource = references[languageId] ?? '';
  const setReferenceSource = (value: string, id = languageId) => {
    if (!isRunning) resetResult();
    setReferences((previous) => ({ ...previous, [id]: value }));
  };
  const hasReferenceSource = Object.values(references).some((value) => value.trim().length > 0);

  const [target, setTarget] = useState<OverrideTarget>();
  const revoke = useMutation({
    mutationFn: ({ languageId, calibrationId, testDataDigest }: OverrideTarget) =>
      revokeCalibrationOverride(
        expectedUserId,
        { problemId: problem.id, languageId },
        { calibrationId, testDataDigest },
      ),
    onSuccess: (_, revoked) => {
      setValidated((previous) => {
        if (previous[revoked.languageId] !== revoked.calibrationId) return previous;
        const next = { ...previous };
        delete next[revoked.languageId];
        return next;
      });
      calibration.reset();
      manual.reset();
      setSelection(undefined);
    },
    onSettled: onCalibrated,
  });
  const targetLimit = target && limitFor(target.languageId);
  const changed =
    !target ||
    target.testDataDigest !== problem.testData?.digest ||
    targetLimit?.limitSource !== 'OVERRIDE' ||
    targetLimit.calibrationId !== target.calibrationId ||
    (revoke.error instanceof ApiError &&
      revoke.error.status === 409 &&
      revoke.error.code !== 'SESSION_CHANGED');
  function reviewOverride(id: string) {
    const limit = limitFor(id);
    if (!problem.testData || limit?.limitSource !== 'OVERRIDE' || !limit.calibrationId) return;
    revoke.reset();
    setTarget({
      languageId: id,
      calibrationId: limit.calibrationId,
      testDataDigest: problem.testData.digest,
      displayName: problem.allowedLanguages.find((item) => item.id === id)?.displayName ?? id,
      summary: limitSummary(limitFields(limit)),
    });
  }
  const manual = useMutation({
    mutationFn: (request: SetProblemLimitsRequest) =>
      setProblemLimits(expectedUserId, problem.id, request),
    onSuccess: (_, request) => {
      clearDraft(request.languageId + ':' + request.kind);
    },
    onSettled: onCalibrated,
  });
  const calibration = useMutation({
    mutationFn: () => {
      if (!values) throw new Error('请检查运行限制。');
      return calibrate(expectedUserId, problem.id, {
        languageId,
        kind,
        ...values,
        referenceSource,
      });
    },
    onSuccess: async (result) => {
      if (result.status === 'VALID') {
        setReferences((previous) => ({ ...previous, [result.languageId]: '' }));
        setValidated((previous) => ({ ...previous, [result.languageId]: result.id }));
        clearDraft(result.languageId + ':' + result.kind);
      }
      await onCalibrated();
    },
  });
  const isRunning = calibration.isPending || manual.isPending || revoke.isPending;
  function resetResult() {
    manual.reset();
    calibration.reset();
    revoke.reset();
  }

  function selectLanguage(id: string, nextKind = kindFor(id)) {
    if (isRunning || !findLanguage(id)) return;
    setSelection({ id, kind: nextKind });
    resetResult();
  }

  function switchMode(next: boolean) {
    if (isRunning) return;
    setBenchmark(next);
    resetResult();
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
      calibrationBlocked = '这是当前基准语言，请直接修改基准限制。';
    if (calibrationBlocked || !benchmark) return calibrationBlocked;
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
    baseId,
    baseRecordId,
    baseLanguage,
    currentLimit,
    previous,
    unchanged,
    languageLimits,
    benchmark,
    switchMode,
    stale,
    readingLimits,
    errors,
    values,
    fetching: effective.isFetching,
    retry: () => void effective.refetch(),
    draft,
    drafts: Object.values(drafts),
    discard(item: LimitDraft) {
      if (isRunning) return;
      clearDraft(item.languageId + ':' + item.kind);
      resetResult();
    },
    saved:
      manual.isSuccess &&
      manual.variables.testDataDigest === problem.testData?.digest &&
      currentLimit?.limitSource === manual.variables.kind &&
      currentLimit.method !== 'BENCHMARK' &&
      currentLimit.calibrationId !== manual.variables.expectedCalibrationId &&
      currentLimit.cpuNs === manual.variables.cpuNs &&
      currentLimit.memoryBytes === manual.variables.memoryBytes &&
      currentLimit.clockNs === manual.variables.clockNs,
    saveError: manual.isError
      ? apiErrorMessage(manual.error, '保存限制失败，请核对最新值后重试。')
      : undefined,
    limits,
    referenceSource,
    sourceFor: (id: string) => references[id],
    hasReferenceSource,
    validated,
    result,
    hasLimitsDraft: Object.keys(drafts).length > 0,
    override: {
      target,
      changed,
      review: reviewOverride,
      pending: revoke.isPending,
      close: () => setTarget(undefined),
      confirm: async () => {
        if (target && !changed) await revoke.mutateAsync(target);
      },
      revoked:
        revoke.isSuccess && revoke.variables.testDataDigest === problem.testData?.digest
          ? revoke.variables
          : undefined,
    },
    isRunning,
    resultMessage:
      result?.status === 'VALID' ? '标定已生效。本次标定的参考代码已清空。' : undefined,
    errorMessage: failure
      ? `${failure}参考源码已保留在当前页面。`
      : calibration.isError
        ? apiErrorMessage(calibration.error, '标定失败，请重试。')
        : undefined,
    blockedReason,
    selectLanguage,
    setLimits,
    setReferenceSource,
    run: () => {
      if (isRunning || !values || stale || !problem.testData || (!benchmark && unchanged)) return;
      resetResult();
      setSelection({ id: languageId, kind });
      if (benchmark) {
        calibration.mutate();
      } else if (currentLimit) {
        manual.mutate({
          languageId,
          kind,
          ...values,
          testDataDigest: problem.testData.digest,
          expectedCalibrationId: currentLimit.calibrationId,
        });
      }
    },
  };
}
