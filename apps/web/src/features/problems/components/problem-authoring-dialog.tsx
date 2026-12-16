import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { TextEditor } from '@/components/editors/text-editor';
import { RequestState } from '@/components/request-state';
import { SelectField } from '@/components/select-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
  type AuthoringPlan as BuildPlan,
  type AuthoringProposal,
  authoringReportPath,
  changeAuthoringJob,
  type CreateAuthoringJob,
  createAuthoringJob,
  getAuthoringJob,
  listAuthoringJobs,
} from '../api/authoring-api';
import { compareBuild } from '../api/problem-package-api';
import { problemKeys } from '../api/problems-api';
import { usePackageMaterials } from '../hooks/use-package-materials';
import type { AnswerDraft } from '../lib/answer-plan';
import { buildTemplate, planFromMaterials, readPlan, validateBuildPlan } from '../lib/build-plan';
import { maxTestcases } from '../lib/test-data-draft';
import { AnswerPlanEditor } from './answer-plan-editor';
import { BuildPlanEditor } from './build-plan-editor';
import { difficultyLabel } from './difficulty-icon';
import { ProblemBuildComparison } from './problem-build-comparison';
import { ProblemMaterialsEditor } from './problem-materials-editor';
import { ConfirmationDialog, formatBytes } from './problem-workbench-dialogs';
import { SafeMarkdown } from './safe-markdown';

type ApplyMode = NonNullable<ProblemAuthoringApplyRequest['mode']>;

const statuses: Record<AuthoringJob['status'], string> = {
  QUEUED: '待执行',
  RUNNING: '运行中',
  SUCCEEDED: '已完成',
  FAILED: '失败',
  CANCELLED: '已取消',
};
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
  AUTHORING_RUNNER_UNAVAILABLE: '验题执行器或产物暂不可用。',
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
  onOpenChange,
  problem,
  blockedReason,
  check,
  refresh,
  onAdopt,
  onCalibrate,
  onMaterialsDirty,
  onPlanDirty,
  view,
  setView,
  answerDraft,
  setAnswerDraft,
  editedPlan,
  setPlan,
  fromTestData,
}: {
  view: AuthoringView;
  setView: (view: AuthoringView) => void;
  editedPlan: BuildPlan | string | undefined;
  setPlan: (next: BuildPlan | string | undefined) => void;
  answerDraft: AnswerDraft | undefined;
  setAnswerDraft: (draft: AnswerDraft | undefined) => void;
  fromTestData: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  problem: AdminProblem;
  blockedReason: string | undefined;
  check: PublishCheck | undefined;
  refresh: () => Promise<void>;
  onAdopt: (proposal: AuthoringProposal) => void;
  onCalibrate: (id?: string) => void;
  onPlanDirty: (value: boolean) => void;
  onMaterialsDirty: (value: boolean) => void;
}) {
  const client = useQueryClient();
  const knowledgeId = useId();
  const answersTab = useRef<HTMLButtonElement>(null);
  const buildTab = useRef<HTMLButtonElement>(null);
  const proposalTab = useRef<HTMLButtonElement>(null);
  const [loadedPlan, setLoadedPlan] = useState<BuildPlan | string>();
  const [savedPlan, setSavedPlan] = useState<BuildPlan | string>();
  const planDirty = editedPlan !== undefined && editedPlan !== savedPlan;
  useEffect(() => onPlanDirty(planDirty), [planDirty, onPlanDirty]);
  const [selected, setSelected] = useState<string>();
  const [formError, setFormError] = useState('');
  const [knowledgePoint, setKnowledgePoint] = useState('');
  const [difficulty, setDifficulty] = useState<ProblemDifficulty>(problem.difficulty);
  const [goal, setGoal] = useState('');
  const [revision, setRevision] = useState<{ id: string; instructions: string }>();
  const [confirmed, setConfirmed] = useState<'apply' | 'adopt' | 'discard'>();
  const [reviewed, setReviewed] = useState<{
    id: string;
    digest: string;
    baseline: string | null;
    version: number;
    mode: ApplyMode;
  }>();
  const key = [...problemKeys.adminProblem(problem.id), 'authoring'] as const;
  const jobs = useQuery({
    queryKey: [...key, 'list'],
    queryFn: ({ signal }) => listAuthoringJobs(problem.id, signal),
    enabled: open,
    staleTime: 0,
    refetchInterval: ({ state }) =>
      state.data?.some((job) => isActive(job.status)) ? 1_500 : false,
    retry: false,
  });
  const id = selected ?? jobs.data?.[0]?.id;
  const detail = useQuery({
    queryKey: [...key, id],
    queryFn: ({ signal }) => getAuthoringJob(problem.id, id ?? '', signal),
    enabled: open && id !== undefined,
    refetchInterval: ({ state }) => (state.data && isActive(state.data.job.status) ? 1_000 : false),
    gcTime: 0,
    retry: false,
  });
  const job = detail.data?.job;
  const proposal = detail.data?.proposal;
  const result = detail.data?.buildResult;
  const answersOnly = job?.mode === 'ANSWERS_ONLY' || result?.mode === 'ANSWERS_ONLY';
  const isDraft = problem.visibility === 'PRIVATE' && problem.status === 'ACTIVE';
  const disabledReason = isDraft ? blockedReason : '只有在用的私有题目可以构建或生成提案。';
  const stale = job !== undefined && job.rowVersion !== problem.rowVersion;
  const selectJob = async (updated: AuthoringJobDetail) => {
    setSelected(updated.job.id);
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
  const materialChangeBlocked = Boolean(blockedReason) || problem.status === 'ARCHIVED';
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
  const canApply =
    !disabledReason &&
    !stale &&
    !!verifiedComparison &&
    verifiedComparison.status !== 'STALE' &&
    verifiedComparison.expectedDigest === (problem.testData?.digest ?? null) &&
    verifiedComparison.actualDigest === result?.testDataDigest;
  const existingCount = problem.testData?.testcaseCount ?? 0;
  const candidateCount = result?.testcaseCount ?? 0;
  // 比对只列差异。相同且同序的测试点不会出现在清单里，也属于重名。
  const addedCount = verifiedComparison?.changes.filter(
    (item) => item.expectedOrdinal === null,
  ).length;
  const appendBlock =
    !canApply || !existingCount
      ? undefined
      : !candidateCount || addedCount !== candidateCount
        ? '候选包含同名测试点，请改名后重新生成才能追加。'
        : existingCount + candidateCount > maxTestcases
          ? `追加后超过 ${maxTestcases} 组上限。`
          : undefined;
  function reviewApplication(mode: ApplyMode) {
    if (!canApply || !verifiedComparison || !job || (mode === 'APPEND' && appendBlock)) return;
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
  const applyLabel = append ? '追加测试点' : reviewed?.baseline ? '替换全部数据' : '应用到草稿';
  const applyImpact = append
    ? `保留现有 ${existingCount} 组，在末尾追加 ${candidateCount} 组，共 ${existingCount + candidateCount} 组。旧标定将过期。`
    : problem.testData
      ? `将用候选的 ${candidateCount} 组测试点替换现有 ${existingCount} 组。内容变化时旧标定将过期。`
      : `将把这 ${candidateCount} 组测试点应用到私有题目。`;
  const sameReview =
    canApply &&
    !(append && appendBlock) &&
    reviewed?.id === job?.id &&
    reviewed?.digest === verifiedComparison?.actualDigest &&
    reviewed?.baseline === verifiedComparison?.expectedDigest &&
    reviewed?.version === problem.rowVersion;
  const create = useMutation({
    gcTime: 0,
    mutationFn: (request: CreateAuthoringJob) => createAuthoringJob(problem.id, request),
    onSuccess: async (updated) => {
      if (updated.job.kind === 'PROPOSAL') setRevision(undefined);
      await selectJob(updated);
    },
  });
  const change = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'cancel' | 'retry' }) =>
      changeAuthoringJob(problem.id, id, action),
    onSuccess: selectJob,
  });
  const apply = useMutation({
    mutationFn: ({ id, digest, version, mode, baseline }: NonNullable<typeof reviewed>) =>
      applyAuthoringBuild(problem.id, id, {
        rowVersion: version,
        testDataDigest: digest,
        ...(baseline ? { mode } : {}),
      }),
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        await Promise.all([refresh(), compare.refetch()]);
      }
    },
    onSuccess: async () => {
      await Promise.all([
        refresh(),
        client.invalidateQueries({ queryKey: problemKeys.limits(problem.id) }),
      ]);
      await client.invalidateQueries({ queryKey: key });
    },
  });

  // 追加后的整套指纹与候选指纹不同。只用当前任务的回执判断这次应用是否仍生效。
  const appliedDigest =
    apply.variables?.id === job?.id && apply.data ? apply.data.digest : result?.testDataDigest;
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
    create.mutate({
      kind: 'PROPOSAL',
      rowVersion: problem.rowVersion,
      knowledgePoint: knowledgePoint.trim(),
      difficulty,
      goal: goal.trim(),
      ...(revision
        ? { basedOnProposalId: revision.id, revisionInstructions: revision.instructions.trim() }
        : {}),
    });
  }

  const actionError = create.error ?? change.error;
  const expectedMode = proposal?.languages[0]?.judgeTemplate === null ? 'ACM' : 'CORE';
  const canAdopt =
    Boolean(proposal) && expectedMode === problem.codeMode && !disabledReason && !stale;

  function switchView(next: AuthoringView) {
    setView(next);
    setFormError('');
    if (!create.isPending) create.reset();
    if (!change.isPending) change.reset();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen && !planDirty && !answerDraft && !materials.draft) {
          setView('jobs');
          setPlan(undefined);
          setSavedPlan(undefined);
          setFormError('');
        }
      }}
    >
      <DialogContent
        className="flex h-[min(90dvh,58rem)] min-w-0 flex-col gap-3 overflow-hidden p-3 sm:max-w-[min(94vw,76rem)] sm:p-5"
        showCloseButton={false}
        initialFocus={view === 'answers' ? answersTab : view === 'build' ? buildTab : undefined}
        onKeyDown={(event) => {
          if (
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
              event.target.closest('[role="dialog"]') !== event.currentTarget)
          )
            return;
          if (view === 'materials') void saveMaterials();
          if (view === 'answers')
            setFormError('标程和输入仅在本页保留，点击生成候选答案提交任务。');
          if (view === 'build')
            setFormError('本次计划仅在工作台保留。如需长期保存，请转到出题材料。');
        }}
      >
        <DialogHeader className="flex-row flex-wrap items-center gap-2 pr-0">
          <DialogTitle className="shrink-0">自动出题</DialogTitle>
          <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
            {problem.title}
          </span>
          <DialogClose render={<Button variant="outline" />}>
            {fromTestData ? '返回测试数据' : '返回题目'}
          </DialogClose>
        </DialogHeader>
        <Tabs
          value={view}
          onValueChange={(next: unknown) => {
            if (
              next === 'answers' ||
              next === 'jobs' ||
              next === 'build' ||
              next === 'proposal' ||
              next === 'materials'
            )
              switchView(next);
          }}
          className="min-h-0 min-w-0 gap-3 [&_[role=tab]]:max-sm:px-2 [&_[role=tab]]:max-sm:text-xs"
        >
          <TabsList
            aria-label="出题工作台"
            variant="line"
            className="h-auto w-full min-w-0 flex-wrap justify-start border-b"
          >
            <TabsTrigger value="jobs" className="min-h-9 flex-none px-3">
              任务记录
            </TabsTrigger>
            <TabsTrigger value="materials" className="min-h-9 flex-none px-3">
              出题材料{materials.draft ? ' · 未保存' : ''}
            </TabsTrigger>
            <TabsTrigger ref={answersTab} value="answers" className="min-h-9 flex-none px-3">
              标程生成答案{answerDraft ? ' · 临时' : ''}
            </TabsTrigger>
            <TabsTrigger ref={buildTab} value="build" className="min-h-9 flex-none px-3">
              高级生成与验题{planDirty ? ' · 临时' : ''}
            </TabsTrigger>
            <TabsTrigger ref={proposalTab} value="proposal" className="min-h-9 flex-none px-3">
              AI 提案
            </TabsTrigger>
          </TabsList>
          {disabledReason ? (
            <p className="text-muted-foreground min-w-0 text-sm">{disabledReason}</p>
          ) : null}
          {actionError ? (
            <p role="alert" className="text-destructive min-w-0 text-sm">
              {apiErrorMessage(actionError, '任务请求未完成。')}
            </p>
          ) : null}

          <TabsContent
            value="materials"
            className="grid min-h-0 min-w-0 grid-cols-1 gap-4 overflow-y-auto px-1 text-sm"
          >
            {planDirty && (
              <p className="text-secondary-foreground text-sm">
                {loadedPlan !== undefined && loadedPlan === editedPlan
                  ? '已载入本次计划，请核对后保存材料。'
                  : materials.draft
                    ? '已有材料草稿，请先保存或放弃修改。'
                    : '载入会替换生成方案和已填写语言的标程，忽略空白错误解。核对后再保存材料。'}
              </p>
            )}
            {materials.query.isPending && !materialValue && (
              <p className="min-w-0 text-sm">正在读取已保存的材料…</p>
            )}
            {materials.query.isError && (
              <div role="alert">
                <p className="min-w-0 text-sm">
                  {apiErrorMessage(materials.query.error, '无法读取出题材料。')}
                </p>
                <Button variant="outline" onClick={() => void materials.query.refetch()}>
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
                      <Button variant="outline" onClick={resumePlan}>
                        用已保存材料填写计划
                      </Button>
                      <p className="text-muted-foreground min-w-0 text-xs">
                        仅复制到本次计划，使用当前题目的语言配置。
                      </p>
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
                  <p role="status" className="text-muted-foreground min-w-0 text-xs">
                    出题材料已保存。
                  </p>
                )}
                {materials.draft && materials.draft.rowVersion !== problem.rowVersion && (
                  <p className="text-muted-foreground min-w-0 text-sm">
                    题目已更新。当前输入已保留，可复制草稿后重新载入。
                  </p>
                )}
                {(materials.save.error || materials.rebuild.error) && (
                  <p role="alert" className="min-w-0 text-sm">
                    {apiErrorMessage(materials.save.error ?? materials.rebuild.error, '操作失败。')}
                  </p>
                )}
                <div className="bg-popover border-border sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 border-t py-2">
                  {planDirty && !materials.draft && (
                    <Button
                      variant="ghost"
                      disabled={materialChangeBlocked}
                      onClick={loadPlan}
                      size="lg"
                    >
                      载入本次构建计划
                    </Button>
                  )}
                  {materials.draft && (
                    <Button
                      variant="ghost"
                      disabled={materials.save.isPending}
                      onClick={() => setConfirmed('discard')}
                      size="lg"
                    >
                      放弃材料修改
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    disabled={
                      !!disabledReason ||
                      !!materials.draft ||
                      materialValue.authoring === 'null' ||
                      materials.rebuild.isPending
                    }
                    loading={materials.rebuild.isPending}
                    onClick={() => void materials.rebuild.mutate()}
                    size="lg"
                  >
                    从头重建
                  </Button>
                  <Button
                    disabled={!canSaveMaterials}
                    loading={materials.save.isPending}
                    aria-keyshortcuts="Control+S Meta+S"
                    onClick={() => void saveMaterials()}
                    size="lg"
                  >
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
          </TabsContent>

          <TabsContent value="answers" className="min-h-0 min-w-0 overflow-y-auto px-1 text-sm">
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
              disabled={!!disabledReason}
              loading={create.isPending}
            />
          </TabsContent>
          <TabsContent value="build" className="min-h-0 min-w-0 overflow-y-auto px-1 text-sm">
            {formError && (
              <p role="status" className="text-muted-foreground min-w-0 text-sm">
                {formError}
              </p>
            )}
            <BuildPlanEditor
              problem={problem}
              value={editedPlan ?? buildTemplate(problem)}
              dirty={planDirty}
              disabled={Boolean(disabledReason) || materials.save.isPending}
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
          </TabsContent>

          <TabsContent value="proposal" className="min-h-0 min-w-0 overflow-y-auto px-1 text-sm">
            <div className="grid min-w-0 gap-3">
              <div className="grid gap-2">
                <label htmlFor={knowledgeId} className="text-secondary-foreground text-sm">
                  知识点
                </label>
                <Input
                  id={knowledgeId}
                  value={knowledgePoint}
                  maxLength={160}
                  onChange={(event) => setKnowledgePoint(event.target.value)}
                />
              </div>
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
              {revision ? (
                <TextEditor
                  aria-label="修订指令"
                  value={revision.instructions}
                  size="auto"
                  placeholder="修订指令"
                  onChange={(instructions) => setRevision({ id: revision.id, instructions })}
                />
              ) : null}
              <p className="text-muted-foreground min-w-0 text-sm">
                知识点、难度、出题目标及选中的 AI 提案会发送给 OpenAI。
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                {revision ? (
                  <Button variant="ghost" onClick={() => setRevision(undefined)} size="lg">
                    改为新提案
                  </Button>
                ) : null}
                <Button
                  disabled={
                    Boolean(disabledReason) ||
                    !knowledgePoint.trim() ||
                    !goal.trim() ||
                    Boolean(revision && !revision.instructions.trim())
                  }
                  loading={create.isPending}
                  onClick={queueProposal}
                  size="lg"
                >
                  {revision ? '生成修订提案' : '生成 AI 提案'}
                </Button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="jobs" className="min-h-0 min-w-0 overflow-y-auto px-1 text-sm">
            <div className="grid min-w-0 gap-4">
              {jobs.isPending ? <p className="min-w-0 text-sm">正在加载出题任务…</p> : null}
              {jobs.error ? (
                <p role="alert" className="min-w-0 text-sm">
                  {apiErrorMessage(jobs.error, '无法加载出题任务。')}
                </p>
              ) : null}
              {jobs.isSuccess && jobs.data.length === 0 ? (
                <RequestState
                  size="inline"
                  variant="empty"
                  title="还没有出题任务。"
                  action={
                    isDraft ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          onClick={() => {
                            switchView('answers');
                            answersTab.current?.focus();
                          }}
                          size="lg"
                        >
                          用标程生成答案
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
                            switchView('build');
                            buildTab.current?.focus();
                          }}
                          size="lg"
                        >
                          高级生成与验题
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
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
              {jobs.data && jobs.data.length > 0 ? (
                <SelectField
                  label="任务"
                  value={id ?? ''}
                  onValueChange={(value) => {
                    if (value) setSelected(value);
                    change.reset();
                  }}
                  items={jobs.data.map((item) => ({
                    value: item.id,
                    label: `${item.mode === 'ANSWERS_ONLY' ? '标程生成答案' : item.kind === 'BUILD' ? '完整验题' : 'AI 提案'} · ${statuses[item.status]} · ${new Date(item.createdAt).toLocaleString()}`,
                  }))}
                />
              ) : null}
              {id && detail.isPending ? <p className="min-w-0 text-sm">正在加载任务结果…</p> : null}
              {detail.error ? (
                <p role="alert" className="min-w-0 text-sm">
                  {apiErrorMessage(detail.error, '无法读取任务。')}
                </p>
              ) : null}
              {job ? (
                <>
                  <p role="status" className="min-w-0 text-sm">
                    {job.kind === 'BUILD' && job.status === 'SUCCEEDED'
                      ? job.appliedAt
                        ? appliesToCurrentData
                          ? '测试数据已应用'
                          : '已应用过这份候选，当前整套数据与候选不同'
                        : answersOnly
                          ? '候选答案已生成 · 尚未应用'
                          : '验题完成 · 测试数据尚未应用'
                      : statuses[job.status]}
                    {job.stage !== 'QUEUED' && job.stage !== 'COMPLETE'
                      ? ` · ${stages[job.stage]}`
                      : null}{' '}
                    · 第 {job.attempt} 次尝试
                  </p>
                  {answersOnly && result?.status === 'SUCCEEDED' && (
                    <p className="min-w-0 text-sm text-amber-800 dark:text-amber-400">
                      仅运行了标准程序，未独立验题。请在报告中抽查输入和输出。
                    </p>
                  )}
                  {detail.data?.errorCode ? (
                    <p className="text-destructive min-w-0 text-sm">
                      {answersOnly && detail.data.errorCode === 'AUTHORING_BUILD_FAILED'
                        ? '生成答案失败，请检查标程、输入和运行报告。'
                        : errorMessages[detail.data.errorCode]}
                    </p>
                  ) : null}
                  {stale && job.appliedAt === null ? (
                    <p className="text-muted-foreground min-w-0 text-sm">
                      {answersOnly
                        ? '题目已修改，请重新生成候选答案。'
                        : '题目已保存新修改，应用前请重新验题。'}
                    </p>
                  ) : null}
                  {result ? (
                    <div className="grid min-w-0 gap-2">
                      {result.testcaseCount == null ? null : (
                        <p className="min-w-0 text-sm">{result.testcaseCount} 个测试点</p>
                      )}
                      {result.testDataDigest ? (
                        <details className="text-muted-foreground min-w-0 text-xs">
                          <summary className="cursor-pointer">测试数据摘要</summary>
                          <span className="font-mono wrap-anywhere">{result.testDataDigest}</span>
                        </details>
                      ) : null}
                      {result.detail ? (
                        <p className="text-destructive min-w-0 text-sm">{result.detail}</p>
                      ) : null}
                      <ul className="grid gap-2">
                        {problem.allowedLanguages
                          .filter(
                            (l) =>
                              !answersOnly || result.languages.some((r) => r.languageId === l.id),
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
                                <p className="min-w-0 text-sm">
                                  {language.displayName} ·{' '}
                                  {answersOnly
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
                                </p>
                                {missing?.map((item) => (
                                  <p
                                    key={item.code}
                                    className="text-muted-foreground min-w-0 text-sm"
                                  >
                                    {item.message}
                                  </p>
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
                        <p className="min-w-0 text-sm">
                          {apiErrorMessage(compare.error, '无法比对测试数据。')}
                        </p>
                        <Button variant="outline" onClick={() => void compare.refetch()}>
                          重新比对
                        </Button>
                      </div>
                    ) : verifiedComparison ? (
                      <div className="grid min-w-0 gap-2">
                        <p className="min-w-0 text-sm">
                          {verifiedComparison.status === 'STALE'
                            ? '当前数据或出题条件已变化。请重新生成后再比对。'
                            : verifiedComparison.expectedDigest !==
                                (problem.testData?.digest ?? null)
                              ? '题目数据有更新，请刷新后重新核对。'
                              : problem.testData
                                ? `现有 ${existingCount} 组 · 候选 ${candidateCount} 组`
                                : `当前题目尚无测试数据。应用这 ${candidateCount} 组后即可标定。`}
                        </p>
                        {appendBlock && (
                          <p role="status" className="text-sm text-amber-800 dark:text-amber-400">
                            {appendBlock}
                          </p>
                        )}
                        <ProblemBuildComparison value={verifiedComparison} />
                      </div>
                    ) : (
                      <p className="min-w-0 text-sm">正在核对测试数据…</p>
                    ))}
                  {proposal ? (
                    <div className="grid min-w-0 gap-3">
                      <p className="min-w-0 text-sm">{proposal.title}</p>
                      <SafeMarkdown value={proposal.statementMarkdown} />
                      <SafeMarkdown value={proposal.inputDescriptionMarkdown} />
                      <SafeMarkdown value={proposal.outputDescriptionMarkdown} />
                      {proposal.constraintsMarkdown ? (
                        <SafeMarkdown value={proposal.constraintsMarkdown} />
                      ) : null}
                      <details>
                        <summary>查看提案样例和语言配置</summary>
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
                      </details>
                      <CodeBlockEditor
                        mode="code"
                        caption="提案构建计划"
                        aria-label="提案构建计划"
                        value={JSON.stringify(proposal.input, null, 2)}
                        onChange={() => {}}
                        readOnly
                        size="compact"
                      />
                      {expectedMode !== problem.codeMode ? (
                        <p className="text-muted-foreground min-w-0 text-sm">
                          此提案的代码模式与当前题目不同。
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {detail.data?.reportAvailable ? (
                      <a
                        className="text-secondary-foreground hover:text-foreground text-sm underline"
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
                        loading={change.isPending}
                        onClick={() => change.mutate({ id: job.id, action: 'cancel' })}
                        size="lg"
                      >
                        取消任务
                      </Button>
                    ) : null}
                    {(job.status === 'FAILED' || job.status === 'CANCELLED') &&
                    job.attempt < 5 &&
                    !stale ? (
                      <Button
                        variant="outline"
                        disabled={Boolean(disabledReason)}
                        loading={change.isPending}
                        onClick={() => change.mutate({ id: job.id, action: 'retry' })}
                        size="lg"
                      >
                        重试
                      </Button>
                    ) : null}
                    {result?.testDataDigest && job.status === 'SUCCEEDED' && !job.appliedAt ? (
                      <>
                        {existingCount > 0 && (
                          <Button
                            variant="outline"
                            disabled={!canApply || apply.isPending}
                            onClick={() => reviewApplication('REPLACE')}
                            size="lg"
                          >
                            替换全部数据
                          </Button>
                        )}
                        <Button
                          disabled={!canApply || !!appendBlock || apply.isPending}
                          onClick={() => reviewApplication(existingCount ? 'APPEND' : 'REPLACE')}
                          size="lg"
                        >
                          {existingCount ? '追加测试点' : '应用到草稿'}
                        </Button>
                      </>
                    ) : null}
                    {appliesToCurrentData ? (
                      <Button
                        variant="outline"
                        onClick={() =>
                          onCalibrate(answersOnly ? result?.languages[0]?.languageId : undefined)
                        }
                        size="lg"
                      >
                        进入标定
                      </Button>
                    ) : null}
                    {proposal ? (
                      <>
                        <Button
                          variant="outline"
                          disabled={Boolean(disabledReason)}
                          onClick={() => {
                            setRevision({ id: job.id, instructions: '' });
                            setView('proposal');
                          }}
                          size="lg"
                        >
                          修订提案
                        </Button>
                        <Button
                          disabled={!canAdopt}
                          onClick={() => setConfirmed('adopt')}
                          size="lg"
                        >
                          采用提案
                        </Button>
                      </>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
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
                : answersOnly
                  ? '应用标程生成的答案'
                  : '应用验题产物'
              : '采用 AI 提案'
        }
        description={
          confirmed === 'discard'
            ? '将重新载入当前题目已保存的标程、生成方案和限额建议。'
            : confirmed === 'apply'
              ? (answersOnly ? '候选答案未经独立验题。' : '') + applyImpact
              : '将替换当前草稿的题面、样例、语言配置和本次构建计划。'
        }
        confirmLabel={
          confirmed === 'discard' ? '放弃修改' : confirmed === 'apply' ? applyLabel : '采用提案'
        }
        loading={apply.isPending}
        confirmDisabled={confirmed === 'apply' && !sameReview}
        onConfirm={async () => {
          if (confirmed === 'discard') {
            setLoadedPlan(undefined);
            materials.edit(undefined);
            materials.query.refetch();
          } else if (confirmed === 'apply' && sameReview && reviewed) {
            await apply.mutateAsync(reviewed);
          } else if (proposal && canAdopt) {
            onAdopt(proposal);
            setPlan(proposal.input);
            setView('build');
          }
        }}
      />
    </Dialog>
  );
}
