import { useForm, useStore } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { AdminProblem, AdminProblemSample, ProblemDifficulty } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

import { getAdminProblem, problemKeys, updateProblem } from '../api/problems-api';
import { getDraftPublishIssues, getSampleIssueMessage } from '../lib/publish-check-status';
import type { ProblemLanguagesHandle } from './problem-languages-editor';
import type { EditableProblemSample } from './problem-sample-list';

type WorkbenchValues = {
  title: string;
  statementMarkdown: string;
  inputDescriptionMarkdown: string;
  outputDescriptionMarkdown: string;
  constraintsMarkdown: string;
  hintMarkdown: string;
  difficulty: ProblemDifficulty;
  tags: string[];
  samples: EditableProblemSample[];
  starterCode: string;
  /** CORE 的驱动代码；ACM 或尚未填写时为空串。 */
  judgeTemplate: string;
};

type SaveSubmission = {
  values: WorkbenchValues;
};

type LanguageSaveFailure = {
  error: unknown;
  statementSaved: boolean;
};

// 停止输入后的防抖自动保存延迟，避免每次击键都触发保存请求。
const AUTOSAVE_DELAY_MS = 800;

function toFormValues(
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
    constraintsMarkdown: problem.constraintsMarkdown ?? '',
    hintMarkdown: problem.hintMarkdown ?? '',
    difficulty: problem.difficulty,
    tags: problem.tags,
    samples: problem.samples.map((sample, index) => ({
      editorId: sampleEditorId(index),
      input: sample.input,
      output: sample.output,
      explanationMarkdown: sample.explanationMarkdown ?? '',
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
    explanationMarkdown: sample.explanationMarkdown.trim() || null,
  }));
}

function statementFields(value: WorkbenchValues) {
  return {
    title: value.title.trim(),
    statementMarkdown: value.statementMarkdown,
    inputDescriptionMarkdown: value.inputDescriptionMarkdown,
    outputDescriptionMarkdown: value.outputDescriptionMarkdown,
    constraintsMarkdown: value.constraintsMarkdown.trim() || null,
    hintMarkdown: value.hintMarkdown.trim() || null,
    difficulty: value.difficulty,
    tags: [...new Set(value.tags.map((tag) => tag.trim()).filter(Boolean))],
    samples: toProblemSamples(value.samples),
  };
}

function sameWorkbenchValues(left: WorkbenchValues, right: WorkbenchValues): boolean {
  return JSON.stringify(workbenchContent(left)) === JSON.stringify(workbenchContent(right));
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

function isSaveConflict(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 409 || error.code?.includes('CONFLICT') === true)
  );
}

// 题面和语言配置共享题目行版本。保存题面成功后，用返回的版本继续保存语言配置。
export function useProblemWorkbenchSave(
  problem: AdminProblem,
  hasReferenceSource: boolean,
  hasToolDraft: boolean,
  editingProblem: boolean,
) {
  const queryClient = useQueryClient();
  const [composing, setComposing] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date>();
  const [languagesDirty, setLanguageDraftDirty] = useState(false);
  const [languageSaving, setLanguageSaving] = useState(false);
  const [languageSaveFailure, setLanguageSaveFailure] = useState<LanguageSaveFailure | null>(null);
  const onLanguageSaveSettled = useCallback((error: Error | null) => {
    // 语言也会独立自动保存，即使已经切回基础信息也要呈现结果。
    if (!error) setLastSavedAt(new Date());
    setLanguageSaveFailure((previous) =>
      error ? { error, statementSaved: previous?.statementSaved ?? false } : null,
    );
  }, []);
  const setLanguagesDirty = useCallback((dirty: boolean) => {
    setLanguageDraftDirty(dirty);
    if (!dirty) setLanguageSaveFailure(null);
  }, []);
  const languageEditor = useRef<ProblemLanguagesHandle>(null);
  // 题目没有草稿：除归档外都可直接编辑，公开题目的修改立即对学生生效。
  const editable = problem.status === 'ACTIVE';
  const isPublic = problem.visibility === 'PUBLIC';
  const autosave = editable && !isPublic;

  // 表单初值只来自打开页面或主动加载最新版本。普通响应会规范化部分字段，写回会打断输入。
  const [defaultValues, setDefaultValues] = useState(() => toFormValues(problem));
  // 一个样例的输入历史跟着它移动。重新从服务端导入时，每个样例获得新的编辑身份。
  const nextSampleEditorId = useRef(defaultValues.samples.length + 1);
  const allocateSampleEditorId = () => nextSampleEditorId.current++;
  // 最近一次成功保存的内容；"有没有未保存修改"就是当前内容是否与它不同。
  const [savedValues, setSavedValues] = useState(defaultValues);
  const form = useForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      // 标题为空时不保存；提示就在标题下方，不打断输入。
      if (composing || !value.title.trim() || languageSaving) return;
      if (isPublic && isDirty && getSampleIssueMessage(getDraftPublishIssues(value))) return;
      let rowVersion = problem.rowVersion;
      let statementSaved = languageSaveFailure?.statementSaved ?? false;
      if (isDirty) {
        try {
          const saved = await save.mutateAsync({ values: cloneWorkbenchValues(value) });
          rowVersion = saved.rowVersion;
          statementSaved = true;
        } catch {
          // 工作台通过 save.error 呈现冲突和重试，题面失败时停止后续写入。
          return;
        }
      }
      if (languagesDirty && languageEditor.current) {
        try {
          await languageEditor.current.save(rowVersion);
        } catch (error) {
          setLanguageSaveFailure({ error, statementSaved });
        }
      }
    },
  });

  const save = useMutation({
    mutationFn: ({ values: value }: SaveSubmission) =>
      updateProblem(problem.id, {
        slug: problem.slug,
        ...statementFields(value),
        starterCode: problem.allowedLanguages[0]?.starterCode ?? '',
        // 驱动代码省略表示不改；ACM 题目不能带它。

        rowVersion: problem.rowVersion,
      }),
    onSuccess: async (saved, submitted) => {
      queryClient.setQueryData(problemKeys.adminProblem(problem.id), saved);
      // 记下发出去的内容，不改编辑区；保存期间又改过的部分自然仍算未保存，会接着保存。
      setSavedValues(submitted.values);
      setLastSavedAt(new Date());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: problemKeys.admin }),
        queryClient.invalidateQueries({ queryKey: problemKeys.detail(problem.slug) }),
      ]);
    },
  });

  const formValues = useStore(form.store, (state) => state.values);
  const isSubmitting = useStore(form.store, (state) => state.isSubmitting);
  const isDirty = !sameWorkbenchValues(formValues, savedValues);
  const titleMissing = !formValues.title.trim();
  const draftIssues = getDraftPublishIssues(formValues);
  const sampleBlockReason = isPublic && isDirty ? getSampleIssueMessage(draftIssues) : undefined;

  const markChanged = () => {
    if (!save.isPending) save.reset();
  };

  // 自动保存：停止修改一会儿后提交；保存进行中再改，等这次完成后接着存最新内容。
  // 保存失败时停下，等管理员处理（再次修改会清掉错误并恢复自动保存）。
  useEffect(() => {
    if (
      composing ||
      !autosave ||
      !isDirty ||
      titleMissing ||
      isSubmitting ||
      save.isError ||
      languageSaving
    )
      return undefined;
    const timer = window.setTimeout(() => void form.handleSubmit(), AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [
    autosave,
    composing,
    form,
    formValues,
    isDirty,
    isSubmitting,
    save.isError,
    titleMissing,
    languageSaving,
  ]);

  const hasUnsavedEdits = isDirty || languagesDirty;
  const hasUnsavedContent = hasUnsavedEdits || hasReferenceSource || hasToolDraft;
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && hasUnsavedContent,
    enableBeforeUnload: hasUnsavedContent,
    withResolver: true,
  });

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
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
          ))
      )
        return;
      if (!composing && editable && hasUnsavedEdits && !isSubmitting && !languageSaving) {
        void form.handleSubmit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [composing, editable, editingProblem, form, hasUnsavedEdits, isSubmitting, languageSaving]);

  // 测试数据、标定和公开都以服务端已保存的内容为准，本地还有没存的修改时先等它存好。
  let unsavedReason: string | undefined;
  if (!editable) unsavedReason = '题目已归档，不能再修改。';
  else if (hasUnsavedEdits) {
    if (titleMissing) unsavedReason = '填写标题后才能保存题目修改。';
    else if (sampleBlockReason) unsavedReason = sampleBlockReason;
    else if (save.isError || languageSaveFailure) unsavedReason = '保存失败，请先处理保存错误。';
    else unsavedReason = autosave ? '正在保存修改，完成后即可继续。' : '先保存题目修改。';
  }

  const reloadLatest = async () => {
    const latest = await getAdminProblem(problem.id);
    queryClient.setQueryData(problemKeys.adminProblem(problem.id), latest);
    const latestValues = toFormValues(latest, allocateSampleEditorId);
    // reset 也会清除 touched，后续渲染必须提供相同的新初值。
    setDefaultValues(latestValues);
    form.reset(latestValues);
    setSavedValues(latestValues);
    save.reset();
  };

  const copyLocalDraft = async () => {
    await navigator.clipboard.writeText(JSON.stringify(workbenchContent(formValues), null, 2));
  };

  return {
    form,
    formValues,
    previewDraft: isDirty
      ? {
          ...statementFields(formValues),
          codeMode: problem.codeMode,
          title: formValues.title.trim() || '（未填写标题）',
        }
      : undefined,
    saveLabel:
      isDirty && languagesDirty
        ? '保存题面和语言并生效'
        : languagesDirty
          ? '保存语言并生效'
          : isDirty
            ? '保存题面并生效'
            : '保存',
    title: formValues.title,
    titleMissing,
    draftIssues,
    sampleBlockReason,
    editable,
    isPublic,
    autosave,
    hasUnsavedEdits,
    hasUnsavedContent,
    unsavedReason,
    isSaving: isSubmitting || languageSaving,
    saveError: save.error,
    conflict: isSaveConflict(save.error),
    languageSaveFailure: languageSaveFailure && {
      error: languageSaveFailure.error,
      statementSaved: languageSaveFailure.statementSaved,
      conflict: isSaveConflict(languageSaveFailure.error),
    },
    onLanguageSaveSettled,
    lastSavedAt,
    languageEditor,
    setComposing,
    composing,
    blockLanguageSave: isDirty || save.isPending,
    setLanguagesDirty,
    setLanguageSaving,
    blocker,
    allocateSampleEditorId,
    markChanged,
    reloadLatest,
    copyLocalDraft,
  };
}
