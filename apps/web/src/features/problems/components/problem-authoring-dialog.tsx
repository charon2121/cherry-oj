import {
  Button,
  cn,
  Disclosure,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  Tabs,
  TextField,
  Typography,
} from '@heroui/react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { TextEditor } from '@/components/editors/text-editor';
import { RequestState } from '@/components/request-state';
import { SelectField } from '@/components/select-field';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type {
  AdminProblem,
  ProblemAuthoringApplyRequest,
  ProblemDifficulty,
  PublishCheck,
} from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import {
  applyAuthoringBuild,
  type AuthoringJob,
  type AuthoringJobDetail,
  type AuthoringJobList,
  type AuthoringPlan as BuildPlan,
  type AuthoringProposal,
  authoringReportPath,
  changeAuthoringJob,
  type CreateAuthoringJob,
  createAuthoringJob,
  getAuthoringJob,
} from '../api/authoring-api';
import { compareBuild } from '../api/problem-package-api';
import { problemKeys } from '../api/problems-api';
import { useAuthoringCandidate } from '../hooks/use-authoring-candidate';
import { usePackageMaterials } from '../hooks/use-package-materials';
import type { AnswerDraft } from '../lib/answer-plan';
import { buildTemplate, planFromMaterials, readPlan, validateBuildPlan } from '../lib/build-plan';
import { maxTestcases } from '../lib/test-data-draft';
import { AnswerPlanEditor } from './answer-plan-editor';
import { BuildPlanEditor } from './build-plan-editor';
import { difficultyLabel } from './difficulty-icon';
import { ProblemBuildComparison } from './problem-build-comparison';
import { ProblemCandidateFiles } from './problem-candidate-files';
import { ProblemMaterialsEditor } from './problem-materials-editor';
import { ConfirmationDialog, formatBytes } from './problem-workbench-dialogs';
import { SafeMarkdown } from './safe-markdown';
import { TestDataVerification } from './test-data-verification';

type ApplyMode = NonNullable<ProblemAuthoringApplyRequest['mode']>;

const statuses: Record<AuthoringJob['status'], string> = {
  QUEUED: '待执行',
  RUNNING: '运行中',
  SUCCEEDED: '已完成',
  FAILED: '失败',
  CANCELLED: '已取消',
};
const generationLabels = {
  ANSWERS_ONLY: {
    name: '标程生成答案',
    ready: '候选答案已生成 · 尚未应用',
    result: '仅运行了标准程序，未独立验题。',
    failure: '生成答案失败，请检查标程、输入和运行报告。',
    stale: '题目已修改，请重新生成候选答案。',
    apply: '应用标程生成的答案',
  },
  GENERATE_CASES: {
    name: '程序生成测试数据',
    ready: '候选数据已生成 · 尚未应用',
    result: '已运行生成器和标程，未独立验题。',
    failure: '生成测试数据失败，请检查生成器、参数、标程和运行报告。',
    stale: '题目已修改，请重新生成候选数据。',
    apply: '应用程序生成的测试数据',
  },
};
function taskName(job: AuthoringJob) {
  if (job.mode) return generationLabels[job.mode].name;
  return job.kind === 'BUILD' ? '完整验题' : 'AI 提案';
}
const stages: Record<AuthoringJob['stage'], string> = {
  QUEUED: '等待执行',
  MODEL: '生成提案',
  INPUT: '读取构建计划',
  GENERATOR: '生成输入',
  VALIDATOR: '校验输入',
  ANSWERS: '生成答案',
  ORACLE: '核对答案',
  LANGUAGES: '验题',
  EXPORT: '导出产物',
  COMPLETE: '完成',
};
const errorMessages: Record<NonNullable<AuthoringJobDetail['errorCode']>, string> = {
  AUTHORING_RUNNER_UNAVAILABLE: '构建执行器或产物暂不可用。',
  AUTHORING_BUILD_FAILED: '验题失败，请检查报告。',
  AUTHORING_MODEL_UNAVAILABLE: '模型服务暂不可用。',
  AUTHORING_MODEL_INVALID_RESULT: '提案中的构建计划格式无效，可修订后重试。',
  AUTHORING_TIMEOUT: '任务超时。',
  AUTHORING_INTERRUPTED: '任务中断，可以重试。',
};
const difficulties: ProblemDifficulty[] = ['UNRATED', 'EASY', 'MEDIUM', 'HARD'];
export type AuthoringView = 'jobs' | 'answers' | 'build' | 'proposal' | 'materials';

function isActive(status: AuthoringJob['status']) {
  return status === 'QUEUED' || status === 'RUNNING';
}

export function ProblemAuthoringDialog({
  open,
  jobs,
  onOpenChange,
  problem,
  blockedReason,
  check,
  refresh,
  onAdopt,
  onCalibrate,
  onMaterialsDirty,
  programDirty,
  onProposalDirty,
  onPlanDirty,
  view,
  setView,
  answerDraft,
  setAnswerDraft,
  onInputsApplied,
  editedPlan,
  setPlan,
  fromTestData,
  inline,
}: {
  jobs: UseQueryResult<AuthoringJobList>;
  inline: boolean;
  view: AuthoringView;
  setView: (view: AuthoringView) => void;
  editedPlan: BuildPlan | string | undefined;
  setPlan: (next: BuildPlan | string | undefined) => void;
  answerDraft: AnswerDraft | undefined;
  setAnswerDraft: (draft: AnswerDraft | undefined) => void;
  onInputsApplied: (saved: { cases: AnswerDraft['cases']; digest: string }) => void;
  fromTestData: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  problem: AdminProblem;
  blockedReason: string | undefined;
  check: PublishCheck | undefined;
  refresh: () => Promise<void>;
  onAdopt: (proposal: AuthoringProposal) => void;
  onCalibrate: (id?: string) => void;
  programDirty: boolean;
  onProposalDirty: (value: boolean) => void;
  onPlanDirty: (value: boolean) => void;
  onMaterialsDirty: (value: boolean) => void;
}) {
  const expectedUserId = useAdminId();
  const client = useQueryClient();
  const answersTab = useRef<HTMLDivElement>(null);
  const jobsTab = useRef<HTMLDivElement>(null);
  const buildTab = useRef<HTMLDivElement>(null);
  const proposalTab = useRef<HTMLDivElement>(null);
  const [loadedPlan, setLoadedPlan] = useState<BuildPlan | string>();
  const [savedPlan, setSavedPlan] = useState<BuildPlan | string>();
  const planDirty = editedPlan !== undefined && editedPlan !== savedPlan;
  useEffect(() => onPlanDirty(planDirty), [planDirty, onPlanDirty]);
  const [selected, setSelected] = useState<AuthoringJob>();
  const [replacementId, setReplacementId] = useState<string>();
  const [formError, setFormError] = useState('');
  const [knowledgePoint, setKnowledgePoint] = useState('');
  const [difficulty, setDifficulty] = useState<ProblemDifficulty>(problem.difficulty);
  const [goal, setGoal] = useState('');
  const [revision, setRevision] = useState<{ id: string; instructions: string }>();
  const knowledgeTooLong = [...knowledgePoint.trim()].length > 160;
  const goalTooLong = [...goal.trim()].length > 4000;
  const revisionTooLong = !!revision && [...revision.instructions.trim()].length > 4000;
  const [submittedProposal, setSubmittedProposal] = useState({
    knowledgePoint: '',
    goal: '',
    difficulty: problem.difficulty,
  });
  const proposalDirty =
    knowledgePoint !== submittedProposal.knowledgePoint ||
    goal !== submittedProposal.goal ||
    difficulty !== submittedProposal.difficulty ||
    !!revision?.instructions;
  useEffect(() => onProposalDirty(proposalDirty), [onProposalDirty, proposalDirty]);
  const [confirmed, setConfirmed] = useState<'apply' | 'adopt' | 'discard'>();
  const [reviewed, setReviewed] = useState<{
    id: string;
    digest: string;
    baseline: string | null;
    version: number;
    mode: ApplyMode;
  }>();
  const key = [...problemKeys.adminProblem(problem.id), 'authoring'] as const;
  const buildDisabled = jobs.data?.capabilities?.build === false;
  const aiDisabled = jobs.data?.capabilities?.ai === false;
  const updateDigest = answerDraft?.updateDigest;
  const inputExpired = !!updateDigest && updateDigest !== problem.testData?.digest;
  // 从测试点更新输出时，不能选用重新生成了输入的任务。
  const updatingSelected = inline && !!updateDigest;
  const visible = (item: AuthoringJob) =>
    !inline || (updatingSelected ? item.mode === 'ANSWERS_ONLY' : item.mode !== undefined);
  const visibleJobs = jobs.data?.items.filter(visible);
  const selection = selected && visible(selected) ? selected : undefined;
  const id = selection?.id ?? visibleJobs?.[0]?.id;
  const detail = useQuery({
    queryKey: [...key, id],
    queryFn: ({ signal }) => getAuthoringJob(problem.id, id ?? '', signal),
    enabled: open && view === 'jobs' && id !== undefined,
    refetchInterval: ({ state }) => (state.data && isActive(state.data.job.status) ? 1_000 : false),
    gcTime: 0,
    retry: false,
  });
  const job = detail.data?.job;
  const proposal = detail.data?.proposal;
  const result = detail.data?.buildResult;
  const generation = job?.mode && generationLabels[job.mode];
  const isDraft = problem.visibility === 'PRIVATE' && problem.status === 'ACTIVE';
  const disabledReason = isDraft ? blockedReason : '只有在用的私有题目可以构建或生成提案。';
  const retryDisabled = job?.kind === 'BUILD' ? buildDisabled : aiDisabled;
  const retryingJob = view === 'jobs' && (job?.status === 'CANCELLED' || job?.status === 'FAILED');
  const requiresAi = view === 'proposal' || (retryingJob && job.kind === 'PROPOSAL');
  const requiresBuild =
    view === 'answers' ||
    view === 'build' ||
    view === 'materials' ||
    (retryingJob && job.kind === 'BUILD');
  const executionReason =
    view === 'answers' && inputExpired
      ? '测试数据已变化，请返回测试数据重新选择。'
      : requiresAi && aiDisabled
        ? 'AI 模型未配置，暂不能生成提案。'
        : requiresBuild && buildDisabled
          ? '执行服务未配置，暂不能生成数据。'
          : undefined;
  const stale = job !== undefined && job.rowVersion !== problem.rowVersion;
  const selectJob = async (updated: AuthoringJobDetail) => {
    setSelected(updated.job);
    client.setQueryData([...key, updated.job.id], updated);
    setView('jobs');
    await client.invalidateQueries({ queryKey: [...key, 'list'] });
  };
  const materials = usePackageMaterials(
    problem,
    open && view === 'materials',
    refresh,
    selectJob,
    onMaterialsDirty,
  );
  const materialValue = materials.draft ?? materials.query.data;
  const materialChangeBlocked =
    programDirty || Boolean(blockedReason) || problem.status === 'ARCHIVED';
  const compare = useQuery({
    queryKey: [...key, id, 'comparison', problem.rowVersion, problem.testData?.digest],
    queryFn: ({ signal }) => compareBuild(problem.id, id ?? '', signal),
    enabled:
      open &&
      view === 'jobs' &&
      job?.status === 'SUCCEEDED' &&
      job.kind === 'BUILD' &&
      !job.appliedAt,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const verifiedComparison = compare.isSuccess && !compare.isFetching ? compare.data : undefined;
  const canPreview =
    open &&
    view === 'jobs' &&
    isDraft &&
    job?.status === 'SUCCEEDED' &&
    job.kind === 'BUILD' &&
    !job.appliedAt &&
    result?.status === 'SUCCEEDED' &&
    !stale &&
    !!verifiedComparison &&
    verifiedComparison.status !== 'STALE' &&
    verifiedComparison.expectedDigest === (problem.testData?.digest ?? null) &&
    verifiedComparison.actualDigest === result?.testDataDigest;
  const existingCount = problem.testData?.testcaseCount ?? 0;
  const candidateCount = result?.testcaseCount ?? 0;
  const singleResult =
    visibleJobs?.length === 1 && job?.kind === 'BUILD' && job.status === 'SUCCEEDED';
  const candidate = useAuthoringCandidate(
    problem.id,
    open && view === 'jobs' ? (job?.id ?? '') : '',
    result?.testDataDigest ?? '',
    candidateCount,
    canPreview,
  );
  const canApply = canPreview && !disabledReason && !!candidate.pair;
  // 比对只列差异。相同且同序的测试点不会出现在清单里，也属于重名。
  const addedCount = verifiedComparison?.changes.filter(
    (item) => item.expectedOrdinal === null,
  ).length;
  // 整套比对会把未选择的测试点列为仅原数据包含。更新输出时忽略它们和顺序差异。
  const compatibleOutputs = !!(
    job?.mode === 'ANSWERS_ONLY' &&
    existingCount &&
    candidateCount &&
    candidateCount <= existingCount &&
    (!updatingSelected ||
      (answerDraft?.cases.length === candidateCount &&
        answerDraft.cases.every((point, i) => point.name === candidate.names?.[i]))) &&
    verifiedComparison?.expectedDigest &&
    verifiedComparison.status !== 'STALE' &&
    verifiedComparison.changes.every(
      (item) =>
        item.actualOrdinal === null || (item.expectedOrdinal !== null && !item.inputChanged),
    )
  );
  const outputsOnly = compatibleOutputs && (updatingSelected || replacementId !== job?.id);
  const changedOutputs =
    verifiedComparison?.changes.filter((item) => item.actualOrdinal !== null && item.outputChanged)
      .length ?? 0;
  const appendBlock =
    !canPreview || !existingCount
      ? undefined
      : !candidateCount || addedCount !== candidateCount
        ? '候选包含同名测试点，请改名后重新生成才能追加。'
        : existingCount + candidateCount > maxTestcases
          ? `追加后超过 ${maxTestcases} 组上限。`
          : undefined;
  function reviewApplication(mode: ApplyMode) {
    if (
      !canApply ||
      !verifiedComparison ||
      !job ||
      (updatingSelected && mode !== 'UPDATE_OUTPUTS') ||
      (mode === 'APPEND' && appendBlock) ||
      (mode === 'UPDATE_OUTPUTS' && (!outputsOnly || !changedOutputs))
    )
      return;
    setReviewed({
      id: job.id,
      digest: verifiedComparison.actualDigest,
      baseline: verifiedComparison.expectedDigest,
      version: problem.rowVersion,
      mode,
    });
    setConfirmed('apply');
  }
  const append = reviewed?.mode === 'APPEND';
  const update = reviewed?.mode === 'UPDATE_OUTPUTS';
  const applyLabel = update
    ? '更新输出'
    : append
      ? '追加测试点'
      : reviewed?.baseline
        ? '替换全部数据'
        : '应用到草稿';
  const applyImpact = update
    ? `仅更新 ${changedOutputs} 组输出，保留全部 ${existingCount} 组输入、原顺序和其余输出。原运行限制将失效。`
    : append
      ? `保留现有 ${existingCount} 组，在末尾追加 ${candidateCount} 组，共 ${existingCount + candidateCount} 组。原运行限制将失效。`
      : problem.testData
        ? `将用候选的 ${candidateCount} 组测试点替换现有 ${existingCount} 组。内容变化时原运行限制将失效。`
        : `将把这 ${candidateCount} 组测试点应用到私有题目。`;
  const sameReview =
    canApply &&
    (!updatingSelected || update) &&
    !(append && appendBlock) &&
    (!update || (outputsOnly && changedOutputs > 0)) &&
    reviewed?.id === job?.id &&
    reviewed?.digest === verifiedComparison?.actualDigest &&
    reviewed?.baseline === verifiedComparison?.expectedDigest &&
    reviewed?.version === problem.rowVersion;
  const create = useMutation({
    gcTime: 0,
    mutationFn: (request: CreateAuthoringJob) =>
      createAuthoringJob(expectedUserId, problem.id, request),
    onSuccess: async (updated) => {
      if (updated.job.kind === 'PROPOSAL') setRevision(undefined);
      await selectJob(updated);
    },
  });
  const change = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'cancel' | 'retry' }) =>
      changeAuthoringJob(expectedUserId, problem.id, id, action),
    onSuccess: selectJob,
  });
  const apply = useMutation({
    mutationFn: ({ id, digest, version, mode, baseline }: NonNullable<typeof reviewed>) =>
      applyAuthoringBuild(expectedUserId, problem.id, id, {
        rowVersion: version,
        testDataDigest: digest,
        ...(baseline ? { mode } : {}),
      }),
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409 && error.code !== 'SESSION_CHANGED') {
        await Promise.all([refresh(), compare.refetch()]);
      }
    },
    onSuccess: async (data, { id, mode }) => {
      // 任务列表也能应用历史候选。仅关联当前工作台实际提交、且确实写入输入文件的那一批。
      const submitted = create.variables;
      if (
        mode !== 'UPDATE_OUTPUTS' &&
        create.data?.job.id === id &&
        submitted?.kind === 'BUILD' &&
        'mode' in submitted.input &&
        submitted.input.mode === 'ANSWERS_ONLY'
      ) {
        onInputsApplied({ cases: submitted.input.cases, digest: data.digest });
      }
      await Promise.all([
        refresh(),
        client.invalidateQueries({ queryKey: problemKeys.limits(problem.id) }),
      ]);
      await client.invalidateQueries({ queryKey: key });
    },
  });

  // 追加后的整套指纹与候选指纹不同。只用当前任务的回执判断这次应用是否仍生效。
  const appliedDigest =
    apply.variables?.id === job?.id && apply.data
      ? apply.data.digest
      : (detail.data?.appliedTestDataDigest ?? result?.testDataDigest);
  const appliesToCurrentData = Boolean(
    job?.appliedAt && appliedDigest && appliedDigest === problem.testData?.digest,
  );
  function resumePlan() {
    const saved = materials.query.data;
    if (!saved || materials.draft || planDirty) return;
    if (saved.rowVersion !== problem.rowVersion) {
      setFormError('题目已更新，请重新读取材料。');
      return;
    }
    const result = planFromMaterials(problem, saved);
    if (result.issue) {
      setFormError(result.issue.message);
      return;
    }
    setPlan(result.data);
    setSavedPlan(result.data);
    switchView('build');
    setFormError('已载入出题材料。请核对样例、验题语言和限制。');
  }
  function loadPlan() {
    if (editedPlan === undefined || materials.draft) return;
    const result = typeof editedPlan === 'string' ? readPlan(editedPlan) : { data: editedPlan };
    if (result.issue) {
      setFormError(result.issue.message);
      return;
    }
    const issue = validateBuildPlan(result.data, problem, 'materials')[0];
    if (issue) {
      setFormError('请先在「高级生成与验题」中修改。' + issue.message);
      return;
    }
    materials.adopt(result.data);
    setLoadedPlan(editedPlan);
    setFormError('');
  }
  const canSaveMaterials =
    !materialChangeBlocked &&
    materials.draft &&
    materials.draft.rowVersion === problem.rowVersion &&
    !materials.save.isPending;
  async function saveMaterials() {
    if (!canSaveMaterials || !materials.draft) return;
    const loaded = loadedPlan;
    const saved = await materials.save.mutate(materials.draft);
    if (saved && loaded !== undefined) {
      setLoadedPlan(undefined);
      setSavedPlan(loaded);
    }
  }

  function queueProposal() {
    const snapshot = { knowledgePoint, goal, difficulty };
    create.mutate(
      {
        kind: 'PROPOSAL',
        rowVersion: problem.rowVersion,
        knowledgePoint: knowledgePoint.trim(),
        difficulty,
        goal: goal.trim(),
        ...(revision
          ? { basedOnProposalId: revision.id, revisionInstructions: revision.instructions.trim() }
          : {}),
      },
      { onSuccess: () => setSubmittedProposal(snapshot) },
    );
  }

  const actionError = create.error ?? change.error;
  const expectedMode = proposal?.languages[0]?.judgeTemplate === null ? 'ACM' : 'CORE';
  const canAdopt =
    Boolean(proposal) &&
    expectedMode === problem.codeMode &&
    !disabledReason &&
    !stale &&
    !programDirty;

  useEffect(() => {
    if (!open) return;
    const target =
      view === 'build'
        ? buildTab
        : view === 'answers'
          ? answersTab
          : inline && view === 'jobs'
            ? jobsTab
            : null;
    if (!target) return;
    const frame = requestAnimationFrame(() => target.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, view, inline]);
  function switchView(next: AuthoringView) {
    setView(next);
    setFormError('');
    if (!create.isPending) create.reset();
    if (!change.isPending) change.reset();
  }

  function changeOpen(next: boolean) {
    onOpenChange(next);
    if (!next && !planDirty && !answerDraft && !materials.draft) {
      setView('jobs');
      setPlan(undefined);
      setSavedPlan(undefined);
      setFormError('');
    }
  }

  function handleSave(event: KeyboardEvent<HTMLElement>) {
    if (
      (event.target instanceof Node && !event.currentTarget.contains(event.target)) ||
      event.defaultPrevented ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      !(event.metaKey || event.ctrlKey) ||
      event.key.toLowerCase() !== 's'
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (
      event.repeat ||
      confirmed ||
      (event.target instanceof Element &&
        event.target.closest('[role="dialog"]') !== (inline ? null : event.currentTarget))
    )
      return;
    if (view === 'materials') void saveMaterials();
    if (view === 'answers') setFormError('标程和输入仅在本页保留，点击生成候选答案提交任务。');
    if (view === 'build') setFormError('本次计划仅在工作台保留。如需长期保存，请转到出题材料。');
  }

  const jobTab = (
    <Tabs.Tab ref={jobsTab} id="jobs" className="w-auto">
      任务记录
      <Tabs.Indicator />
    </Tabs.Tab>
  );
  // 弹窗内由各标签页独立滚动，借用弹窗边距给滚动条留位。嵌入工作台时保留原宽度。
  const scrollPanel = cn(
    'mt-0 min-h-0 min-w-0 overflow-y-auto p-0 text-sm',
    inline ? 'px-1' : '-me-3 w-auto ps-1 pe-4 [scrollbar-gutter:stable]',
  );
  const tools = (
    <Tabs
      variant={inline ? 'primary' : 'secondary'}
      selectedKey={view}
      onSelectionChange={(next: unknown) => {
        if (
          next === 'answers' ||
          next === 'jobs' ||
          next === 'build' ||
          next === 'proposal' ||
          next === 'materials'
        )
          switchView(next);
      }}
      className="min-h-0 min-w-0 gap-3 [&_[role=tab]]:scroll-mt-36 [&_[role=tab]]:max-sm:px-2"
    >
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
        {inline && (
          <div className="mr-auto flex min-w-0 items-center gap-2">
            <Button size="sm" variant="ghost" onPress={() => changeOpen(false)}>
              <ArrowLeft aria-hidden />
              {fromTestData ? '返回测试数据' : '返回程序'}
            </Button>
            <span className="text-muted text-sm tabular-nums">现有 {existingCount} 组</span>
          </div>
        )}
        <Tabs.ListContainer className={inline ? 'max-w-full' : 'w-full'}>
          <Tabs.List aria-label={inline ? '生成与记录' : '出题工作台'}>
            {!inline && jobTab}
            {!inline && (
              <Tabs.Tab id="materials" className="w-auto">
                出题材料{materials.draft ? ' · 未保存' : ''}
                <Tabs.Indicator />
              </Tabs.Tab>
            )}
            <Tabs.Tab ref={answersTab} id="answers" className="w-auto">
              {updateDigest ? '更新答案' : '标程生成答案'}
              {answerDraft && !inline ? ' · 临时' : ''}
              <Tabs.Indicator />
            </Tabs.Tab>

            {inline && jobTab}
            {!inline && (
              <Tabs.Tab ref={buildTab} id="build" className="w-auto">
                高级生成与验题{planDirty ? ' · 临时' : ''}
                <Tabs.Indicator />
              </Tabs.Tab>
            )}
            {!inline && (
              <Tabs.Tab ref={proposalTab} id="proposal" className="w-auto">
                AI 提案
                <Tabs.Indicator />
              </Tabs.Tab>
            )}
          </Tabs.List>
        </Tabs.ListContainer>
      </div>
      {disabledReason || executionReason ? (
        <Typography type="body-sm" color="muted" className="min-w-0">
          {disabledReason ?? executionReason}
        </Typography>
      ) : null}
      {actionError ? (
        <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
          {apiErrorMessage(actionError, '任务请求未完成。')}
        </p>
      ) : null}

      <Tabs.Panel id="materials" className={cn(scrollPanel, 'grid grid-cols-1 gap-4')}>
        {programDirty && (
          <Typography type="body-sm" color="muted">
            请先在程序区保存或放弃标程草稿，再修改出题材料。
          </Typography>
        )}
        {planDirty && (
          <Typography type="body-sm" className="text-default-foreground">
            {loadedPlan !== undefined && loadedPlan === editedPlan
              ? '已载入本次计划，请核对后保存材料。'
              : materials.draft
                ? '已有材料草稿，请先保存或放弃修改。'
                : '载入会替换生成方案和已填写语言的标程，忽略空白错误解。核对后再保存材料。'}
          </Typography>
        )}
        {materials.query.isPending && !materialValue && (
          <Typography type="body-sm" className="min-w-0">
            正在读取已保存的材料…
          </Typography>
        )}
        {materials.query.isError && (
          <div role="alert">
            <Typography type="body-sm" className="min-w-0">
              {apiErrorMessage(materials.query.error, '无法读取出题材料。')}
            </Typography>
            <Button variant="outline" onPress={() => void materials.query.refetch()}>
              重新读取
            </Button>
          </div>
        )}
        {materialValue && (
          <>
            {!planDirty &&
              !materials.draft &&
              !materialChangeBlocked &&
              (materialValue.authoring !== 'null' ||
                materialValue.references.some((item) => item.referenceSource)) && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" onPress={resumePlan}>
                    用已保存材料填写计划
                  </Button>
                  <Typography type="body-sm" color="muted" className="min-w-0">
                    沿用当前题目的语言配置
                  </Typography>
                </div>
              )}
            <ProblemMaterialsEditor
              problem={problem}
              value={materialValue}
              readOnly={materialChangeBlocked || materials.save.isPending}
              onChange={(next) => {
                setLoadedPlan(undefined);
                materials.edit(next);
              }}
            />
            {materials.save.isSuccess && !materials.draft && (
              <p role="status" className="text-muted min-w-0 text-sm">
                出题材料已保存。
              </p>
            )}
            {materials.draft && materials.draft.rowVersion !== problem.rowVersion && (
              <Typography type="body-sm" color="muted" className="min-w-0">
                题目已更新。当前输入已保留，可复制草稿后重新载入。
              </Typography>
            )}
            {(materials.save.error || materials.rebuild.error) && (
              <p role="alert" className="min-w-0 text-sm">
                {apiErrorMessage(materials.save.error ?? materials.rebuild.error, '操作失败。')}
              </p>
            )}
            <div className="bg-overlay border-border sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 border-t py-2">
              {planDirty && !materials.draft && (
                <Button
                  variant="ghost"
                  isDisabled={materialChangeBlocked}
                  onPress={loadPlan}
                  size="lg"
                >
                  载入本次构建计划
                </Button>
              )}
              {materials.draft && (
                <Button
                  variant="ghost"
                  isDisabled={materials.save.isPending}
                  onPress={() => setConfirmed('discard')}
                  size="lg"
                >
                  放弃材料修改
                </Button>
              )}
              <Button
                variant="outline"
                isDisabled={
                  !!disabledReason ||
                  buildDisabled ||
                  !!materials.draft ||
                  materialValue.authoring === 'null' ||
                  materials.rebuild.isPending
                }
                isPending={materials.rebuild.isPending}
                onPress={() => void materials.rebuild.mutate()}
                size="lg"
              >
                {materials.rebuild.isPending && <Spinner size="sm" color="current" />}
                从头重建
              </Button>
              <Button
                isDisabled={!canSaveMaterials}
                isPending={materials.save.isPending}
                aria-keyshortcuts="Control+S Meta+S"
                onPress={() => void saveMaterials()}
                size="lg"
              >
                {materials.save.isPending && <Spinner size="sm" color="current" />}
                保存材料
              </Button>
            </div>
            {formError && (
              <p role="alert" className="min-w-0 text-sm">
                {formError}
              </p>
            )}
          </>
        )}
      </Tabs.Panel>

      <Tabs.Panel id="answers" className={scrollPanel}>
        {formError && (
          <p role="status" className="min-w-0 text-sm">
            {formError}
          </p>
        )}
        <AnswerPlanEditor
          problem={problem}
          draft={answerDraft}
          onChange={(next) => {
            setAnswerDraft(next);
            setFormError('');
          }}
          onGenerate={(input) =>
            create.mutate({ kind: 'BUILD', rowVersion: problem.rowVersion, input })
          }
          disabled={!isDraft}
          generationBlocked={!!disabledReason || buildDisabled || inputExpired}
          loading={create.isPending}
        />
      </Tabs.Panel>
      <Tabs.Panel id="build" className={scrollPanel}>
        {formError && (
          <p role="status" className="text-muted min-w-0 text-sm">
            {formError}
          </p>
        )}
        <BuildPlanEditor
          problem={problem}
          value={editedPlan ?? buildTemplate(problem)}
          dirty={planDirty}
          disabled={Boolean(disabledReason) || buildDisabled || materials.save.isPending}
          transferBlocked={materialChangeBlocked || materials.save.isPending}
          loading={create.isPending}
          onChange={(next) => {
            setPlan(next);
            setFormError('');
          }}
          onReset={() => {
            setPlan(undefined);
            setFormError('');
          }}
          onBuild={(input) =>
            create.mutate({ kind: 'BUILD', rowVersion: problem.rowVersion, input })
          }
          onTransfer={() => {
            switchView('materials');
          }}
        />
      </Tabs.Panel>

      <Tabs.Panel id="proposal" inert={create.isPending} className={scrollPanel}>
        <div className="grid min-w-0 gap-3">
          <TextField
            value={knowledgePoint}
            isInvalid={knowledgeTooLong}
            onChange={setKnowledgePoint}
            fullWidth
          >
            <Label>知识点</Label>
            <Input />
            <FieldError>知识点最多 160 个字符。</FieldError>
          </TextField>
          <SelectField
            label="难度"
            value={difficulty}
            items={difficulties.map((value) => ({
              value,
              label: difficultyLabel(value),
            }))}
            onValueChange={(value) => {
              const selected = difficulties.find((item) => item === value);
              if (selected) setDifficulty(selected);
            }}
          />
          <TextEditor
            aria-label="出题目标"
            value={goal}
            onChange={setGoal}
            size="compact"
            placeholder="出题目标"
          />
          {goalTooLong && (
            <p role="alert" className="text-danger-soft-foreground">
              出题目标最多 4000 个字符。
            </p>
          )}
          {revision ? (
            <TextEditor
              aria-label="修订指令"
              value={revision.instructions}
              size="auto"
              placeholder="修订指令"
              onChange={(instructions) => setRevision({ id: revision.id, instructions })}
            />
          ) : null}
          {revisionTooLong && (
            <p role="alert" className="text-danger-soft-foreground">
              修订指令最多 4000 个字符。
            </p>
          )}
          <Typography type="body-sm" color="muted" className="min-w-0">
            知识点、难度、出题目标及选中的 AI 提案会发送给 OpenAI。
          </Typography>
          <div className="flex flex-wrap justify-end gap-2">
            {revision ? (
              <Button variant="ghost" onPress={() => setRevision(undefined)} size="lg">
                改为新提案
              </Button>
            ) : null}
            <Button
              isDisabled={
                Boolean(disabledReason) ||
                aiDisabled ||
                knowledgeTooLong ||
                goalTooLong ||
                revisionTooLong ||
                !knowledgePoint.trim() ||
                !goal.trim() ||
                Boolean(revision && !revision.instructions.trim())
              }
              isPending={create.isPending}
              onPress={queueProposal}
              size="lg"
            >
              {create.isPending && <Spinner size="sm" color="current" />}
              {revision ? '生成修订提案' : '生成 AI 提案'}
            </Button>
          </div>
        </div>
      </Tabs.Panel>

      <Tabs.Panel
        id="jobs"
        className={inline ? 'mt-0 min-w-0 overflow-visible p-0 px-1 text-sm' : scrollPanel}
      >
        <div className="grid min-w-0 grid-cols-1 gap-3 [&_:focus]:scroll-mb-24">
          {jobs.isPending ? (
            <Typography type="body-sm" className="min-w-0">
              正在加载出题任务…
            </Typography>
          ) : null}
          {jobs.error ? (
            <p role="alert" className="min-w-0 text-sm">
              {apiErrorMessage(jobs.error, '无法加载出题任务。')}
            </p>
          ) : null}
          {jobs.isSuccess && visibleJobs?.length === 0 && !selection ? (
            <RequestState
              size="inline"
              variant="empty"
              title={inline ? '还没有生成记录。' : '还没有出题任务。'}
              action={
                isDraft && !inline ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      onPress={() => {
                        switchView('answers');
                        answersTab.current?.focus();
                      }}
                      size="lg"
                    >
                      用标程生成答案
                    </Button>
                    <Button
                      variant="outline"
                      onPress={() => {
                        switchView('build');
                        buildTab.current?.focus();
                      }}
                      size="lg"
                    >
                      高级生成与验题
                    </Button>
                    <Button
                      variant="outline"
                      onPress={() => {
                        switchView('proposal');
                        proposalTab.current?.focus();
                      }}
                      size="lg"
                    >
                      创建 AI 提案
                    </Button>
                  </div>
                ) : undefined
              }
            >
              {null}
            </RequestState>
          ) : null}
          {visibleJobs && visibleJobs.length > 0 && !singleResult ? (
            <SelectField
              label="任务"
              value={id ?? ''}
              onValueChange={(value) => {
                if (value) setSelected(visibleJobs.find((item) => item.id === value));
                change.reset();
              }}
              items={visibleJobs.map((item) => ({
                value: item.id,
                label: `${taskName(item)} · ${statuses[item.status]} · ${new Date(item.createdAt).toLocaleString()}`,
              }))}
            />
          ) : null}
          {id && detail.isPending ? (
            <Typography type="body-sm" className="min-w-0">
              正在加载任务结果…
            </Typography>
          ) : null}
          {detail.error ? (
            <p role="alert" className="min-w-0 text-sm">
              {apiErrorMessage(detail.error, '无法读取任务。')}
            </p>
          ) : null}
          {job ? (
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                <p role="status" className="min-w-0 text-sm font-medium">
                  {singleResult && job.mode === 'GENERATE_CASES' && `${taskName(job)} · `}
                  {job.kind === 'BUILD' && job.status === 'SUCCEEDED'
                    ? job.appliedAt
                      ? appliesToCurrentData
                        ? '测试数据已应用'
                        : '已应用过这份候选，当前整套数据与候选不同'
                      : (generation?.ready ?? '验题完成 · 测试数据尚未应用')
                    : statuses[job.status]}
                  {job.stage !== 'QUEUED' && job.stage !== 'COMPLETE'
                    ? ` · ${stages[job.stage]}`
                    : null}{' '}
                  {job.attempt > 1 && ` · 第 ${job.attempt} 次尝试`}
                  {candidateCount > 0 && ` · ${candidateCount} 组`}
                </p>
                {singleResult && (
                  <time className="text-muted text-xs tabular-nums" dateTime={job.createdAt}>
                    {new Date(job.createdAt).toLocaleString()}
                  </time>
                )}
                {generation && result?.status === 'SUCCEEDED' && (
                  <Typography type="body-sm" className="text-warning-soft-foreground min-w-0">
                    {generation.result}
                  </Typography>
                )}
                {canPreview && result?.testDataDigest && (
                  <TestDataVerification
                    problemId={problem.id}
                    candidateJobId={job.id}
                    digest={result.testDataDigest}
                    count={candidateCount}
                    names={[]}
                    disabled={!canApply}
                  />
                )}
              </div>
              {canPreview && (
                <ProblemCandidateFiles
                  preview={candidate}
                  onRefresh={() =>
                    void Promise.all([refresh(), detail.refetch(), compare.refetch()])
                  }
                />
              )}
              {detail.data?.errorCode ? (
                <Typography type="body-sm" className="text-danger-soft-foreground min-w-0">
                  {generation && detail.data.errorCode === 'AUTHORING_BUILD_FAILED'
                    ? generation.failure
                    : errorMessages[detail.data.errorCode]}
                </Typography>
              ) : null}
              {stale && job.appliedAt === null ? (
                <Typography type="body-sm" color="muted" className="min-w-0">
                  {generation?.stale ?? '题目已保存新修改，应用前请重新验题。'}
                </Typography>
              ) : null}
              {result ? (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  {(!verifiedComparison || verifiedComparison.status === 'NO_BASELINE') &&
                  result.testDataDigest ? (
                    <Disclosure className="order-last min-w-0">
                      <Disclosure.Heading level={3}>
                        <Button slot="trigger" variant="ghost" size="sm">
                          测试数据摘要
                          <Disclosure.Indicator />
                        </Button>
                      </Disclosure.Heading>
                      <Disclosure.Content>
                        <Disclosure.Body className="text-muted font-mono text-xs wrap-anywhere">
                          {result.testDataDigest}
                        </Disclosure.Body>
                      </Disclosure.Content>
                    </Disclosure>
                  ) : null}
                  {result.detail ? (
                    <Typography type="body-sm" className="text-danger-soft-foreground min-w-0">
                      {result.detail}
                    </Typography>
                  ) : null}
                  <ul className="grid min-w-0 gap-2">
                    {problem.allowedLanguages
                      .filter(
                        (l) => !generation || result.languages.some((r) => r.languageId === l.id),
                      )
                      .map((language) => {
                        const measured = result.languages.find(
                          (item) => item.languageId === language.id,
                        );
                        const readiness = appliesToCurrentData
                          ? check?.languages?.find((item) => item.languageId === language.id)
                          : undefined;
                        const missing = readiness?.checks.filter((item) => !item.passed);
                        return (
                          <li key={language.id} className="grid gap-1">
                            <Typography type="body-sm" className="min-w-0">
                              {language.displayName} ·{' '}
                              {generation
                                ? measured?.verdict === 'RAN'
                                  ? '标程运行完成'
                                  : '未完成生成'
                                : measured?.status === 'PASSED'
                                  ? '验题通过'
                                  : measured?.status === 'FAILED'
                                    ? '验题失败'
                                    : '未验题'}
                              {measured?.maxCpuNs !== undefined
                                ? ` · ${(measured.maxCpuNs / 1_000_000).toFixed(2)} ms`
                                : ''}
                              {measured?.maxMemoryBytes !== undefined
                                ? ` · ${formatBytes(measured.maxMemoryBytes)}`
                                : ''}
                            </Typography>
                            {missing?.map((item) => (
                              <Typography
                                key={item.code}
                                type="body-sm"
                                color="muted"
                                className="min-w-0"
                              >
                                {item.message}
                              </Typography>
                            ))}
                          </li>
                        );
                      })}
                  </ul>
                </div>
              ) : null}
              {job.kind === 'BUILD' &&
                job.status === 'SUCCEEDED' &&
                !job.appliedAt &&
                (compare.isError ? (
                  <div role="alert">
                    <Typography type="body-sm" className="min-w-0">
                      {apiErrorMessage(compare.error, '无法比对测试数据。')}
                    </Typography>
                    <Button variant="outline" onPress={() => void compare.refetch()}>
                      重新比对
                    </Button>
                  </div>
                ) : verifiedComparison ? (
                  <div className="grid min-w-0 gap-2 empty:hidden">
                    {verifiedComparison.status !== 'STALE' &&
                      verifiedComparison.expectedDigest !== (problem.testData?.digest ?? null) && (
                        <Typography type="body-sm" className="min-w-0">
                          题目数据有更新，请刷新后重新核对。
                        </Typography>
                      )}
                    {updatingSelected && canApply && !compatibleOutputs && (
                      <p role="status" className="text-warning-soft-foreground text-sm">
                        候选名称或输入与所选测试点不匹配，无法更新输出。
                      </p>
                    )}
                    {!updatingSelected && !compatibleOutputs && appendBlock && (
                      <p role="status" className="text-warning-soft-foreground text-sm">
                        {appendBlock}
                      </p>
                    )}
                    {verifiedComparison.status !== 'NO_BASELINE' && (
                      <ProblemBuildComparison
                        value={verifiedComparison}
                        outputsOnly={outputsOnly}
                        action={
                          canApply &&
                          compatibleOutputs &&
                          !updatingSelected && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="w-fit"
                              onPress={() => setReplacementId(outputsOnly ? job.id : undefined)}
                            >
                              {outputsOnly ? '改为整套替换并查看差异' : '改为只更新输出'}
                            </Button>
                          )
                        }
                      />
                    )}
                  </div>
                ) : (
                  <Typography type="body-sm" className="min-w-0">
                    正在核对测试数据…
                  </Typography>
                ))}
              {proposal ? (
                <div className="grid min-w-0 gap-3">
                  <Typography type="body-sm" className="min-w-0">
                    {proposal.title}
                  </Typography>
                  <SafeMarkdown value={proposal.statementMarkdown} />
                  <SafeMarkdown value={proposal.inputDescriptionMarkdown} />
                  <SafeMarkdown value={proposal.outputDescriptionMarkdown} />
                  {proposal.constraintsMarkdown ? (
                    <SafeMarkdown value={proposal.constraintsMarkdown} />
                  ) : null}
                  <Disclosure className="min-w-0">
                    <Disclosure.Heading level={3}>
                      <Button
                        slot="trigger"
                        variant="ghost"
                        size="sm"
                        className="text-start whitespace-normal"
                      >
                        查看提案样例和语言配置
                        <Disclosure.Indicator />
                      </Button>
                    </Disclosure.Heading>
                    <Disclosure.Content>
                      <Disclosure.Body>
                        <TextEditor
                          aria-label="提案样例和语言配置"
                          value={JSON.stringify(
                            { samples: proposal.samples, languages: proposal.languages },
                            null,
                            2,
                          )}
                          onChange={() => {}}
                          readOnly
                          size="compact"
                        />
                      </Disclosure.Body>
                    </Disclosure.Content>
                  </Disclosure>
                  <CodeBlockEditor
                    mode="code"
                    caption="提案构建计划"
                    aria-label="提案构建计划"
                    value={JSON.stringify(proposal.input, null, 2)}
                    onChange={() => {}}
                    readOnly
                    size="compact"
                  />
                  {programDirty && (
                    <Typography type="body-sm" color="muted">
                      采用提案会更新语言，请先保存或放弃标准程序草稿。
                    </Typography>
                  )}
                  {expectedMode !== problem.codeMode ? (
                    <Typography type="body-sm" color="muted" className="min-w-0">
                      此提案的代码模式与当前题目不同。
                    </Typography>
                  ) : null}
                </div>
              ) : null}
              <div className="bg-overlay border-border sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t py-2">
                {detail.data?.reportAvailable ? (
                  <a
                    className="text-default-foreground hover:text-foreground mr-auto text-sm underline"
                    href={authoringReportPath(problem.id, job.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    查看报告
                  </a>
                ) : null}
                {isActive(job.status) ? (
                  <Button
                    variant="outline"
                    isPending={change.isPending}
                    onPress={() => change.mutate({ id: job.id, action: 'cancel' })}
                    size="lg"
                  >
                    {change.isPending && <Spinner size="sm" color="current" />}
                    取消任务
                  </Button>
                ) : null}
                {(job.status === 'FAILED' || job.status === 'CANCELLED') &&
                job.attempt < 5 &&
                !stale ? (
                  <Button
                    variant="outline"
                    isDisabled={Boolean(disabledReason) || retryDisabled}
                    isPending={change.isPending}
                    onPress={() => change.mutate({ id: job.id, action: 'retry' })}
                    size="lg"
                  >
                    {change.isPending && <Spinner size="sm" color="current" />}
                    重试
                  </Button>
                ) : null}
                {result?.testDataDigest && job.status === 'SUCCEEDED' && !job.appliedAt ? (
                  <>
                    {existingCount > 0 &&
                      !updatingSelected &&
                      !outputsOnly &&
                      !!verifiedComparison && (
                        <Button
                          variant="outline"
                          isDisabled={!canApply || apply.isPending}
                          onPress={() => reviewApplication('REPLACE')}
                          size="lg"
                        >
                          替换全部数据
                        </Button>
                      )}
                    {(outputsOnly || (!compatibleOutputs && !updatingSelected)) && (
                      <Button
                        isDisabled={
                          !canApply ||
                          (outputsOnly ? !changedOutputs : !!appendBlock) ||
                          apply.isPending
                        }
                        onPress={() =>
                          reviewApplication(
                            outputsOnly ? 'UPDATE_OUTPUTS' : existingCount ? 'APPEND' : 'REPLACE',
                          )
                        }
                        size="lg"
                      >
                        {outputsOnly ? '更新输出' : existingCount ? '追加测试点' : '应用到草稿'}
                      </Button>
                    )}
                  </>
                ) : null}
                {appliesToCurrentData ? (
                  <Button
                    variant="outline"
                    onPress={() =>
                      onCalibrate(generation ? result?.languages[0]?.languageId : undefined)
                    }
                    size="lg"
                  >
                    设置运行限制
                  </Button>
                ) : null}
                {proposal ? (
                  <>
                    <Button
                      variant="outline"
                      isDisabled={Boolean(disabledReason) || aiDisabled}
                      onPress={() => {
                        setRevision({ id: job.id, instructions: '' });
                        setView('proposal');
                      }}
                      size="lg"
                    >
                      修订提案
                    </Button>
                    <Button isDisabled={!canAdopt} onPress={() => setConfirmed('adopt')} size="lg">
                      采用提案
                    </Button>
                  </>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </Tabs.Panel>
    </Tabs>
  );

  return (
    <>
      {inline ? (
        open && (
          <section
            aria-label="标程生成答案"
            className="studio-panel grid min-w-0 grid-cols-1 gap-3 pb-8"
            onKeyDownCapture={handleSave}
          >
            {tools}
          </section>
        )
      ) : (
        <Modal.Backdrop isOpen={open} onOpenChange={changeOpen}>
          <Modal.Container size="lg">
            <Modal.Dialog
              className="flex h-[min(90dvh,58rem)] min-w-0 flex-col gap-3 overflow-hidden p-3 sm:max-w-[min(94vw,76rem)] sm:p-5"
              render={(props) => <section {...props} onKeyDownCapture={handleSave} />}
            >
              <Modal.Header className="flex-row flex-wrap items-center gap-2 pr-0">
                <Modal.Heading className="shrink-0">自动出题</Modal.Heading>
                <span className="text-muted min-w-0 flex-1 truncate text-sm">{problem.title}</span>
                <Button slot="close" variant="outline">
                  {fromTestData ? '返回测试数据' : '返回题目'}
                </Button>
              </Modal.Header>
              {tools}
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      )}
      <ConfirmationDialog
        open={open && confirmed !== undefined}
        onOpenChange={(next) => {
          if (!next) setConfirmed(undefined);
        }}
        title={
          confirmed === 'discard'
            ? '放弃材料修改'
            : confirmed === 'apply'
              ? reviewed?.baseline
                ? applyLabel
                : (generation?.apply ?? '应用验题产物')
              : '采用 AI 提案'
        }
        description={
          confirmed === 'discard'
            ? '将重新载入当前题目已保存的标程、生成方案和限额建议。'
            : confirmed === 'apply'
              ? (generation ? '候选数据未经独立验题。' : '') + applyImpact
              : '将替换当前草稿的题面、样例、语言配置和本次构建计划。'
        }
        confirmLabel={
          confirmed === 'discard' ? '放弃修改' : confirmed === 'apply' ? applyLabel : '采用提案'
        }
        loading={apply.isPending}
        confirmDisabled={
          (confirmed === 'apply' && !sameReview) || (confirmed === 'adopt' && !canAdopt)
        }
        onConfirm={async () => {
          if (confirmed === 'discard') {
            setLoadedPlan(undefined);
            materials.edit(undefined);
            materials.query.refetch();
          } else if (confirmed === 'apply' && sameReview && reviewed) {
            await apply.mutateAsync(reviewed);
          } else if (confirmed === 'adopt' && proposal && canAdopt) {
            onAdopt(proposal);
            setPlan(proposal.input);
            setView('build');
          }
        }}
      />
    </>
  );
}
