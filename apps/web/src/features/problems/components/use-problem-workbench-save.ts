import { useForm, useStore } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AdminProblem, AdminProblemSample, ProblemDifficulty } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

import { problemKeys, updateProblem } from '../api/problems-api';
import { problemTitleState } from '../lib/problem-identity';
import { getDraftPublishIssues, getSampleIssueMessage } from '../lib/publish-check-status';
import { mergeStatement, type StatementField } from '../lib/statement-merge';
import { maxProblemSamples, type StatementMarkdown } from '../lib/statement-sections';
import type { ProblemLanguagesHandle } from './problem-languages-editor';
import type { EditableProblemSample } from './problem-sample-list';

export type WorkbenchValues = StatementMarkdown & {
  title: string;
  difficulty: ProblemDifficulty;
  tags: string[];
  samples: EditableProblemSample[];
  starterCode: string;
  /** CORE 的驱动代码；ACM 或尚未填写时为空串。 */
  judgeTemplate: string;
};

type SaveSubmission = {
  values: WorkbenchValues;
  base: AdminProblem;
};

type LanguageSaveFailure = {
  error: unknown;
  statementSaved: boolean;
};

// 停止输入后的防抖自动保存延迟，避免每次击键都触发保存请求。
export const AUTOSAVE_DELAY_MS = 800;

export function toFormValues(
  problem: AdminProblem,
  sampleEditorId: (index: number) => number = (index) => index + 1,
): WorkbenchValues {
  const language = problem.allowedLanguages[0];
  if (!language) throw new Error('题目语言配置为空。');
  return {
    title: problem.title,
    statementMarkdown: problem.statementMarkdown,
    inputDescriptionMarkdown: problem.inputDescriptionMarkdown,
    outputDescriptionMarkdown: problem.outputDescriptionMarkdown,
    constraintsMarkdown: problem.constraintsMarkdown,
    hintMarkdown: problem.hintMarkdown,
    difficulty: problem.difficulty,
    tags: problem.tags,
    samples: problem.samples.map((sample, index) => ({
      editorId: sampleEditorId(index),
      input: sample.input,
      output: sample.output,
      explanationMarkdown: sample.explanationMarkdown,
    })),
    starterCode: language.starterCode,
    judgeTemplate: language.judgeTemplate ?? '',
  };
}

function toProblemSamples(samples: EditableProblemSample[]): AdminProblemSample[] {
  return samples.map((sample, index) => ({
    ordinal: index + 1,
    input: sample.input,
    output: sample.output,
    explanationMarkdown: sample.explanationMarkdown,
  }));
}

function statementFields(value: WorkbenchValues) {
  return {
    title: value.title.trim(),
    statementMarkdown: value.statementMarkdown,
    inputDescriptionMarkdown: value.inputDescriptionMarkdown,
    outputDescriptionMarkdown: value.outputDescriptionMarkdown,
    constraintsMarkdown: value.constraintsMarkdown,
    hintMarkdown: value.hintMarkdown,
    difficulty: value.difficulty,
    tags: [...new Set(value.tags.map((tag) => tag.trim()).filter(Boolean))],
    samples: toProblemSamples(value.samples),
  };
}

function sameWorkbenchValues(left: WorkbenchValues, right: WorkbenchValues): boolean {
  return (
    left.title === right.title &&
    left.statementMarkdown === right.statementMarkdown &&
    left.inputDescriptionMarkdown === right.inputDescriptionMarkdown &&
    left.outputDescriptionMarkdown === right.outputDescriptionMarkdown &&
    left.constraintsMarkdown === right.constraintsMarkdown &&
    left.hintMarkdown === right.hintMarkdown &&
    left.difficulty === right.difficulty &&
    left.tags.length === right.tags.length &&
    left.tags.every((tag, i) => tag === right.tags[i]) &&
    left.samples.length === right.samples.length &&
    left.samples.every((sample, i) => {
      const other = right.samples[i];
      return (
        sample === other ||
        (sample.input === other?.input &&
          sample.output === other.output &&
          sample.explanationMarkdown === other.explanationMarkdown)
      );
    })
  );
}

function workbenchContent(value: WorkbenchValues) {
  return {
    ...value,
    samples: value.samples.map(({ input, output, explanationMarkdown }) => ({
      input,
      output,
      explanationMarkdown,
    })),
  };
}

function cloneWorkbenchValues(value: WorkbenchValues): WorkbenchValues {
  return {
    ...value,
    tags: [...value.tags],
    samples: value.samples.map((sample) => ({ ...sample })),
  };
}

export function canKeepWorkbenchDraft(error: unknown) {
  if (!(error instanceof ApiError) || error.code === 'SESSION_CHANGED') return false;
  const { status, kind } = error;
  if (status === undefined) return kind === 'network' || kind === 'timeout';
  // 代理返回 HTML 或响应截断时，仍须服从原始 HTTP 状态，尤其是 401、403、404。
  return (
    status === 408 || status === 429 || status >= 500 || (kind === 'contract' && status === 200)
  );
}

function isSaveConflict(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    ((error.status === 409 && error.code !== 'SESSION_CHANGED') ||
      error.code?.includes('CONFLICT') === true)
  );
}

// 题面和语言配置共享题目行版本。保存题面成功后，用返回的版本继续保存语言配置。
export function useProblemWorkbenchSave(
  problem: AdminProblem,
  hasReferenceSource: boolean,
  hasToolDraft: boolean,
  editingProblem: boolean,
  readFailed = false,
) {
  const expectedUserId = useAdminId();
  const queryClient = useQueryClient();
  const [composing, setComposing] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date>();
  const [writeError, setWriteError] = useState<unknown>(null);
  const [languagesDirty, setLanguageDraftDirty] = useState(false);
  const [languageSaveFailure, setLanguageSaveFailure] = useState<LanguageSaveFailure | null>(null);
  const languageConflict = isSaveConflict(languageSaveFailure?.error);
  const setLanguagesDirty = useCallback((dirty: boolean) => {
    setLanguageDraftDirty(dirty);
    // 继续输入不能消除行版本冲突。只有撤回草稿或明确同步最新版本后才能再写入。
    setLanguageSaveFailure((failure) => (dirty && isSaveConflict(failure?.error) ? failure : null));
  }, []);
  const languageEditor = useRef<ProblemLanguagesHandle>(null);
  // 题目没有草稿：除归档外都可直接编辑，公开题目的修改保存后立即生效。
  const editable = problem.status === 'ACTIVE';
  const isPublic = problem.visibility === 'PUBLIC';
  const autosave = editable && !isPublic;

  // 服务器可能会规范化字段。保存成功时记下发出的原文，避免写回编辑器打断输入。
  const [initial, setInitial] = useState(() => ({
    formId: problem.id + '-' + problem.rowVersion,
    defaultValues: toFormValues(problem),
  }));
  // 每次载入整份题面时，原有样例使用序号。新建和复制的样例在序号范围之外分配身份。
  const nextSampleEditorId = useRef(maxProblemSamples + 1);
  const allocateSampleEditorId = useCallback(() => nextSampleEditorId.current++, []);
  // 题面、样例和语言共用一个版本。后台读取到的版本不能直接用来提交当前编辑区。
  const [{ base, values: savedValues }, setSnapshot] = useState<SaveSubmission>({
    base: problem,
    values: initial.defaultValues,
  });
  const form = useForm({
    ...initial,
    onSubmit: async ({ value }) => {
      if (
        readFailed ||
        !editable ||
        composing ||
        problemTitleState(value.title).error ||
        conflict ||
        newer
      )
        return;
      if (isPublic && isDirty && getSampleIssueMessage(getDraftPublishIssues(value))) return;
      // 合并时最新版本可能已公开。先等工作台切换到新的保存方式，避免沿用旧的自动保存。
      if (base.status !== 'ACTIVE' || base.visibility !== problem.visibility) return;
      let rowVersion = base.rowVersion;
      // 只提交本次点击时的快照。等待题面写入期间新输入的代码仍是草稿。
      const languageSave = languagesDirty ? languageEditor.current?.save : undefined;
      let statementSaved = languageSaveFailure?.statementSaved ?? false;
      if (isDirty) {
        try {
          setWriteError(null);
          const saved = await save.mutateAsync({ values: cloneWorkbenchValues(value), base });
          rowVersion = saved.rowVersion;
          statementSaved = true;
        } catch (error) {
          // 在提交结束前记录失败，避免离开保护在 Mutation 通知到达前再次提交。
          setWriteError(error);
          return;
        }
      }
      if (languageSave) {
        try {
          const saved = await languageSave(rowVersion);
          await recordWrite(saved);
          setLanguageSaveFailure(null);
        } catch (error) {
          setLanguageSaveFailure({ error, statementSaved });
        }
      }
    },
  });

  function cacheProblem(incoming: AdminProblem) {
    queryClient.setQueryData<AdminProblem>(problemKeys.adminProblem(incoming.id), (cached) => {
      if (!cached || cached.rowVersion < incoming.rowVersion) return incoming;
      if (cached.rowVersion > incoming.rowVersion) return cached;
      // 测试数据独立更新，不递增题面的行版本。
      return Date.parse(cached.updatedAt) > Date.parse(incoming.updatedAt) ? cached : incoming;
    });
  }

  async function recordWrite(saved: AdminProblem, submitted?: WorkbenchValues) {
    await queryClient.cancelQueries({ queryKey: problemKeys.adminProblem(saved.id), exact: true });
    // 语言写入接在题面写入之后。保存期间新输入的内容仍是草稿。
    setSnapshot((previous) => ({ base: saved, values: submitted ?? previous.values }));
    cacheProblem(saved);
    setLastSavedAt(new Date());
    void queryClient.invalidateQueries({ queryKey: [...problemKeys.admin, 'list'] });
    void queryClient.invalidateQueries({ queryKey: problemKeys.publishCheck(saved.id) });
    if (!submitted) {
      void queryClient.invalidateQueries({ queryKey: problemKeys.limits(saved.id) });
    }
    if (saved.visibility === 'PUBLIC') {
      if (!submitted) {
        void queryClient.invalidateQueries({ queryKey: problemKeys.readyLanguages(saved.slug) });
      }
      void queryClient.invalidateQueries({ queryKey: problemKeys.detail(saved.slug) });
      void queryClient.invalidateQueries({ queryKey: [...problemKeys.all, 'public-list'] });
    }
  }

  const save = useMutation({
    gcTime: 0,
    // 断网时也让本次请求及时失败，保留草稿与重试入口，避免离开操作无限挂起。
    networkMode: 'always',
    mutationFn: ({ values: value, base }: SaveSubmission) =>
      updateProblem(expectedUserId, problem.id, {
        slug: base.slug,
        ...statementFields(value),
        starterCode: base.allowedLanguages[0]?.starterCode ?? '',
        // 驱动代码省略表示不改；ACM 题目不能带它。
        rowVersion: base.rowVersion,
      }),
    onSuccess: (saved, submitted) => recordWrite(saved, submitted.values),
  });

  const formValues = useStore(form.store, (state) => state.values);
  const isSubmitting = useStore(form.store, (state) => state.isSubmitting);
  const isDirty = !sameWorkbenchValues(formValues, savedValues);
  const hasUnsavedEdits = isDirty || languagesDirty;
  const newer = problem.rowVersion > base.rowVersion;
  const needsComparison = newer && hasUnsavedEdits && !isSubmitting;
  const saveError = needsComparison && !languageConflict ? '服务端已有更新' : writeError;
  const conflict = needsComparison || isSaveConflict(writeError) || languageConflict;

  // 数据、限制或公开操作也会重读题目。只在没有本地修改时同步外部版本。
  // 编辑区只随整份题面的载入重建，保存回执和单纯的版本变化都保留光标与撤销历史。
  if (newer && !hasUnsavedEdits && !isSubmitting && !composing && !conflict) {
    const values = toFormValues(problem);
    if (sameWorkbenchValues(toFormValues(base), values)) {
      setSnapshot({ base: problem, values: savedValues });
    } else {
      setSnapshot({ base: problem, values });
      setInitial({ formId: problem.id + '-' + problem.rowVersion, defaultValues: values });
      setLastSavedAt(undefined);
    }
  }

  const titleError = problemTitleState(formValues.title).error;
  const draftIssues = getDraftPublishIssues(formValues);
  const sampleBlockReason = isPublic && isDirty ? getSampleIssueMessage(draftIssues) : undefined;

  const markChanged = useCallback(() => {
    setWriteError((previous: unknown) => (isSaveConflict(previous) ? previous : null));
  }, []);
  const requestSave = useCallback(() => {
    if (!form.state.isSubmitting && !conflict) void form.handleSubmit();
  }, [form, conflict]);

  const otherDraft = hasReferenceSource || hasToolDraft;
  const hasUnsavedContent = hasUnsavedEdits || isSubmitting || otherDraft;
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && hasUnsavedContent,
    enableBeforeUnload: hasUnsavedContent,
    withResolver: true,
  });

  // 路由器保留原目的地（含浏览器后退）。保存过程中继续输入时，再提交最新快照。
  // 只自动处理可安全落库的私有草稿，其他未提交内容仍由用户决定。
  const leaving = blocker.status === 'blocked';
  const canAutosave =
    autosave &&
    !readFailed &&
    !composing &&
    !titleError &&
    !conflict &&
    !saveError &&
    !languageSaveFailure;
  const flushOnLeave = leaving && !otherDraft && canAutosave;
  const confirmLeave =
    leaving && hasUnsavedContent && !flushOnLeave && (!isSubmitting || otherDraft);
  useEffect(() => {
    if (!leaving || isSubmitting) return;
    if (!hasUnsavedContent) blocker.proceed?.();
    else if (flushOnLeave) requestSave();
  }, [blocker, leaving, isSubmitting, hasUnsavedContent, flushOnLeave, requestSave]);

  // 输入中防抖，切去数据等后续阶段时立即写入。语言单独输入由语言编辑器防抖，
  // 所有入口共享同一次表单提交，避免两个请求抢占同一行版本。
  useEffect(() => {
    if (!canAutosave || !isDirty || isSubmitting || leaving) return;
    const timer = window.setTimeout(requestSave, editingProblem ? AUTOSAVE_DELAY_MS : 0);
    return () => window.clearTimeout(timer);
  }, [canAutosave, editingProblem, formValues, isDirty, isSubmitting, leaving, requestSave]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 's'
      )
        return;
      event.preventDefault();
      // 弹窗可能由 Portal 或放大后的编辑器承载，焦点切换时也不能保存背景题目。
      if (
        !editingProblem ||
        event.repeat ||
        document.querySelector(
          '[role="dialog"][data-open], [role="alertdialog"][data-open], dialog[open]',
        ) ||
        (event.target instanceof Element &&
          event.target.closest(
            ':is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]):not([data-closed])',
          ))
      )
        return;
      if (!composing && editable && hasUnsavedEdits && !isSubmitting) {
        requestSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [composing, editable, editingProblem, hasUnsavedEdits, isSubmitting, requestSave]);

  // 测试数据、标定和公开都以服务端已保存的内容为准，本地还有没存的修改时先等它存好。
  let unsavedReason: string | undefined;
  if (readFailed) unsavedReason = '请先重新加载题目。';
  else if (!editable) unsavedReason = '题目已归档，不能再修改。';
  else if (hasUnsavedEdits || isSubmitting) {
    if (titleError) unsavedReason = titleError;
    else if (sampleBlockReason) unsavedReason = sampleBlockReason;
    else if (saveError || languageSaveFailure) unsavedReason = '保存失败，请先处理保存错误。';
    else if (isSubmitting) unsavedReason = '正在保存题目修改…';
    else unsavedReason = autosave ? '等待自动保存' : '先保存题目修改。';
  }

  const latestKnownVersion = Math.max(base.rowVersion, problem.rowVersion);
  const applyComparison = (latest: AdminProblem, keepLocal: ReadonlySet<StatementField>) => {
    // 对比期间题目可能再次更新。过期的选择不能改动当前草稿或回退缓存。
    const cached = queryClient.getQueryData<AdminProblem>(problemKeys.adminProblem(problem.id));
    if (latest.rowVersion < Math.max(latestKnownVersion, cached?.rowVersion ?? 0)) return;
    const latestValues = toFormValues(latest);
    const merged = mergeStatement(form.state.values, latestValues, keepLocal);
    // 只在明确选定内容后才推进版本。取消比较时，打开工作台的行版本和表单均不动。
    cacheProblem(latest);
    setInitial({ formId: latest.id + '-' + latest.rowVersion, defaultValues: merged });
    if (latest.rowVersion === base.rowVersion) form.reset(merged);
    // 只把服务端已有的内容标为已保存。保留的本地修改仍需按题目当前可见性保存。
    setSnapshot({ base: latest, values: latestValues });
    setLastSavedAt(undefined);
    setWriteError(null);
    setLanguageSaveFailure(null);
    void queryClient.invalidateQueries({ queryKey: problemKeys.publishCheck(problem.id) });
    void queryClient.invalidateQueries({ queryKey: problemKeys.limits(problem.id) });
    void queryClient.invalidateQueries({ queryKey: [...problemKeys.admin, 'list'] });
  };

  const previewDraft = useMemo(
    () =>
      isDirty
        ? {
            ...statementFields(formValues),
            codeMode: problem.codeMode,
            title: formValues.title.trim() || '（未填写标题）',
          }
        : undefined,
    [isDirty, formValues, problem.codeMode],
  );

  return {
    form,
    formValues,
    previewDraft,
    requestSave,
    confirmLeave,
    saveSubject: languagesDirty ? (isDirty ? '题面和语言' : '语言配置') : '题面',
    saveLabel:
      isDirty && languagesDirty
        ? '保存题面和语言并生效'
        : languagesDirty
          ? '保存语言并生效'
          : isDirty
            ? '保存题面并生效'
            : '保存',
    title: formValues.title,
    titleInvalid: !!titleError,
    draftIssues,
    sampleBlockReason,
    editable,
    isPublic,
    autosave,
    hasUnsavedEdits,
    hasUnsavedContent,
    unsavedReason,
    isSaving: isSubmitting,
    saveError,
    conflict,
    languageSaveFailure: languageSaveFailure && {
      error: languageSaveFailure.error,
      statementSaved: languageSaveFailure.statementSaved && !isDirty,
      conflict: languageConflict,
    },
    lastSavedAt,
    languageEditor,
    languageProblem: problem.rowVersion === base.rowVersion ? problem : base,
    setComposing,
    composing,
    blockLanguageSave: readFailed || isDirty || isSubmitting || leaving || !!saveError,
    setLanguagesDirty,
    blocker,
    allocateSampleEditorId,
    markChanged,
    comparison: {
      base: savedValues,
      local: formValues,
      languagesDirty,
      problem: base,
      latestKnownVersion,
      onApply: applyComparison,
    },
    localDraft: saveError ? JSON.stringify(workbenchContent(formValues), null, 2) : '',
  };
}
