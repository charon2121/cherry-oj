import { useEffect, useRef, useState } from 'react';

import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AdminProblem } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { newIdempotencyKey } from '@/lib/api/idempotency-key';
import { referenceSizeError } from '@/lib/source-size';

import type { AuthoringJobDetail, AuthoringPlan } from '../api/authoring-api';
import {
  getMaterials,
  type MaterialDraft,
  rebuildPackage,
  saveMaterials,
} from '../api/problem-package-api';

type MaterialRead =
  | { status: 'ready'; data: MaterialDraft; requestedVersion: number }
  | { status: 'error'; error: unknown };
type ActionState = { status: 'idle' | 'pending' | 'success' } | { status: 'error'; error: unknown };

// 标程与出题材料共用整份快照和行版本。读取结果只驻留在当前页面，不进 Query 缓存。
export function useMaterialSnapshot(
  problem: AdminProblem,
  enabled: boolean,
  refresh: () => Promise<void>,
  onSaved?: () => void,
) {
  const expectedUserId = useAdminId();
  const [result, setResult] = useState<MaterialRead>();
  const [attempt, setAttempt] = useState(0);
  const [saveState, setSaveState] = useState<ActionState>({ status: 'idle' });
  const readRequest = useRef<AbortController | undefined>(undefined);
  const mounted = useRef(false);

  // 关闭面板释放已保存的私有源码；尚未提交的草稿由当前题目的工作台保留。
  if (!enabled && result) setResult(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    readRequest.current = controller;
    void getMaterials(problem.id, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted)
          setResult({ status: 'ready', data, requestedVersion: problem.rowVersion });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ status: 'error', error });
      },
    );
    return () => controller.abort();
  }, [enabled, problem.id, problem.rowVersion, attempt]);
  const query = {
    data: result?.status === 'ready' ? result.data : undefined,
    isPending: enabled && !result,
    isRefreshing:
      enabled && result?.status === 'ready' && result.requestedVersion !== problem.rowVersion,
    isError: result?.status === 'error',
    error: result?.status === 'error' ? result.error : null,
    refetch: () => {
      readRequest.current?.abort();
      setResult(undefined);
      setAttempt((count) => count + 1);
    },
  };
  async function saveDraft(value: MaterialDraft) {
    if (saveState.status === 'pending') return;
    setSaveState({ status: 'pending' });
    try {
      for (const reference of value.references) {
        if (!reference.referenceSource) continue;
        const issue = referenceSizeError(problem.codeMode, reference.referenceSource);
        if (issue) throw new Error(reference.languageId + ' 的' + issue);
      }
      const saved = await saveMaterials(expectedUserId, problem.id, value);
      if (!mounted.current) return;
      readRequest.current?.abort();
      setResult({ status: 'ready', data: saved, requestedVersion: problem.rowVersion });
      onSaved?.();
      await refresh();
      if (mounted.current) setSaveState({ status: 'success' });
      return true;
    } catch (error) {
      if (!mounted.current) return;
      setSaveState({ status: 'error', error });
      if (error instanceof ApiError && error.code === 'ROW_VERSION_CONFLICT') await refresh();
    }
  }
  const save = {
    mutate: saveDraft,
    isPending: saveState.status === 'pending',
    isSuccess: saveState.status === 'success',
    error: saveState.status === 'error' ? saveState.error : null,
  };
  return { query, save, mounted, resetSave: () => setSaveState({ status: 'idle' }) };
}

export function usePackageMaterials(
  problem: AdminProblem,
  enabled: boolean,
  refresh: () => Promise<void>,
  selectJob: (job: AuthoringJobDetail) => Promise<void>,
  onDirty: (dirty: boolean) => void,
) {
  const expectedUserId = useAdminId();
  const [draft, setDraft] = useState<MaterialDraft>();
  const { query, save, mounted, resetSave } = useMaterialSnapshot(problem, enabled, refresh, () => {
    setDraft(undefined);
    onDirty(false);
  });
  const [buildState, setBuildState] = useState<ActionState>({ status: 'idle' });
  const repeatKey = useRef<{ version: number; key: string } | undefined>(undefined);
  function edit(value: MaterialDraft | undefined) {
    setDraft(value);
    resetSave();
    onDirty(Boolean(value));
  }
  async function startBuild() {
    if (buildState.status === 'pending') return;
    setBuildState({ status: 'pending' });
    if (!repeatKey.current || repeatKey.current.version !== problem.rowVersion) {
      repeatKey.current = { version: problem.rowVersion, key: newIdempotencyKey() };
    }
    try {
      const job = await rebuildPackage(
        expectedUserId,
        problem.id,
        problem.rowVersion,
        repeatKey.current.key,
      );
      if (!mounted.current) return;
      repeatKey.current = undefined;
      await selectJob(job);
      setBuildState({ status: 'success' });
    } catch (error) {
      if (mounted.current) setBuildState({ status: 'error', error });
    }
  }
  const rebuild = {
    mutate: startBuild,
    isPending: buildState.status === 'pending',
    error: buildState.status === 'error' ? buildState.error : null,
  };
  function adopt(plan: AuthoringPlan) {
    const value = draft ?? query.data;
    if (!value) return;
    const sources = new Map(
      value.references.map((item) => [item.languageId, item.referenceSource]),
    );
    const languages = plan.languages.map(({ languageId, referenceSource, ...item }) => {
      if (referenceSource) sources.set(languageId, referenceSource);
      return {
        ...item,
        wrongSolutions: item.wrongSolutions.filter((wrong) => wrong.source !== ''),
        languageId,
        solutionPrefix:
          problem.allowedLanguages.find((lang) => lang.id === languageId)?.solutionPrefix ?? null,
      };
    });
    edit({
      ...value,
      references: Array.from(sources, ([languageId, referenceSource]) => ({
        languageId,
        referenceSource,
      })),
      authoring: JSON.stringify(
        {
          ...plan,
          generatorSource: plan.generatorSource || null,
          validatorSource: plan.validatorSource || null,
          oracleSource: plan.oracleSource || null,
          languages,
        },
        null,
        2,
      ),
    });
  }
  return { query, draft, edit, adopt, save, rebuild };
}
