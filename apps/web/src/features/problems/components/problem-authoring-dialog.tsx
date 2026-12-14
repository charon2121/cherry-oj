import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Button } from '@/components/ui/button';
import { CodeBlockEditor } from '@/components/ui/code-block-editor';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TextEditor } from '@/components/ui/text-editor';
import { Text } from '@/components/ui/typography';
import type { AdminProblem, ProblemDifficulty, PublishCheck } from '@/generated/api';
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
import { buildTemplate, planFromMaterials, readPlan, validateBuildPlan } from '../lib/build-plan';
import { BuildPlanEditor } from './build-plan-editor';
import { difficultyLabel } from './difficulty-icon';
import { ProblemBuildComparison } from './problem-build-comparison';
import { ProblemMaterialsEditor } from './problem-materials-editor';
import { ConfirmationDialog, formatBytes } from './problem-workbench-dialogs';
import { SafeMarkdown } from './safe-markdown';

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
type AuthoringView = 'jobs' | 'build' | 'proposal' | 'materials';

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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  problem: AdminProblem;
  blockedReason: string | undefined;
  check: PublishCheck | undefined;
  refresh: () => Promise<void>;
  onAdopt: (proposal: AuthoringProposal) => void;
  onCalibrate: () => void;
  onPlanDirty: (value: boolean) => void;
  onMaterialsDirty: (value: boolean) => void;
}) {
  const client = useQueryClient();
  const knowledgeId = useId();
  const [view, setView] = useState<AuthoringView>('jobs');
  const buildTab = useRef<HTMLButtonElement>(null);
  const proposalTab = useRef<HTMLButtonElement>(null);
  const [editedPlan, setPlan] = useState<BuildPlan | string>();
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
    verifiedComparison.actualDigest === result?.testDataDigest;
  const sameReview =
    canApply &&
    reviewed?.id === job?.id &&
    reviewed?.digest === verifiedComparison?.actualDigest &&
    reviewed?.baseline === verifiedComparison?.expectedDigest &&
    reviewed?.version === problem.rowVersion;
  const create = useMutation({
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
    mutationFn: ({ id, digest }: { id: string; digest: string }) =>
      applyAuthoringBuild(problem.id, id, {
        rowVersion: problem.rowVersion,
        testDataDigest: digest,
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
      setFormError('请先在「生成数据」中修改。' + issue.message);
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
    create.reset();
    change.reset();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen && !planDirty && !materials.draft) {
          setView('jobs');
          setPlan(undefined);
          setSavedPlan(undefined);
          setFormError('');
        }
      }}
    >
      <DialogContent
        size="lg"
        className="flex max-w-5xl min-w-0 flex-col gap-3 overflow-hidden p-4 sm:p-5"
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
          if (view === 'build')
            setFormError('本次计划仅在工作台保留。如需长期保存，请转到出题材料。');
        }}
      >
        <DialogHeader>
          <DialogTitle>自动出题</DialogTitle>
          <p className="text-fg-meta min-w-0 truncate text-xs">
            {problem.title} · {problem.slug}
          </p>
        </DialogHeader>
        <Tabs
          value={view}
          className="min-h-0 gap-3"
          onValueChange={(next: unknown) => {
            if (next === 'jobs' || next === 'build' || next === 'proposal' || next === 'materials')
              switchView(next);
          }}
        >
          <TabsList aria-label="出题工作台">
            <TabsTrigger value="jobs">任务记录</TabsTrigger>
            <TabsTrigger value="materials">
              出题材料{materials.draft ? ' · 未保存' : ''}
            </TabsTrigger>
            <TabsTrigger ref={buildTab} value="build">
              生成数据{planDirty ? ' · 临时' : ''}
            </TabsTrigger>
            <TabsTrigger ref={proposalTab} value="proposal">
              AI 提案
            </TabsTrigger>
          </TabsList>
          {disabledReason ? (
            <Text size="sm" tone="muted">
              {disabledReason}
            </Text>
          ) : null}
          {actionError ? (
            <Text role="alert" className="text-danger" size="sm">
              {apiErrorMessage(actionError, '任务请求未完成。')}
            </Text>
          ) : null}

          <TabsContent
            value="materials"
            className="grid min-w-0 grid-cols-1 gap-4 overflow-y-auto px-1"
          >
            {planDirty && (
              <p className="text-fg-2 text-sm">
                {loadedPlan !== undefined && loadedPlan === editedPlan
                  ? '已载入本次计划，请核对后保存材料。'
                  : materials.draft
                    ? '已有材料草稿，请先保存或放弃修改。'
                    : '载入会替换生成方案和已填写语言的标程，忽略空白错误解。核对后再保存材料。'}
              </p>
            )}
            {materials.query.isPending && !materialValue && (
              <Text size="sm">正在读取已保存的材料…</Text>
            )}
            {materials.query.isError && (
              <div role="alert">
                <Text size="sm">
                  {apiErrorMessage(materials.query.error, '无法读取出题材料。')}
                </Text>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void materials.query.refetch()}
                >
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
                      <Button size="sm" variant="secondary" onClick={resumePlan}>
                        用已保存材料填写计划
                      </Button>
                      <Text size="xs" tone="meta">
                        仅复制到本次计划，使用当前题目的语言配置。
                      </Text>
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
                  <Text size="xs" tone="muted" role="status">
                    出题材料已保存。
                  </Text>
                )}
                {materials.draft && materials.draft.rowVersion !== problem.rowVersion && (
                  <Text size="sm" tone="muted">
                    题目已更新。当前输入已保留，可复制草稿后重新载入。
                  </Text>
                )}
                {(materials.save.error || materials.rebuild.error) && (
                  <Text size="sm" role="alert">
                    {apiErrorMessage(materials.save.error ?? materials.rebuild.error, '操作失败。')}
                  </Text>
                )}
                <div className="bg-surface-raised border-border-soft sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 border-t py-2">
                  {planDirty && !materials.draft && (
                    <Button variant="ghost" disabled={materialChangeBlocked} onClick={loadPlan}>
                      载入本次构建计划
                    </Button>
                  )}
                  {materials.draft && (
                    <Button
                      variant="ghost"
                      disabled={materials.save.isPending}
                      onClick={() => setConfirmed('discard')}
                    >
                      放弃材料修改
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    disabled={
                      !!disabledReason ||
                      !!materials.draft ||
                      materialValue.authoring === 'null' ||
                      materials.rebuild.isPending
                    }
                    loading={materials.rebuild.isPending}
                    onClick={() => void materials.rebuild.mutate()}
                  >
                    从头重建
                  </Button>
                  <Button
                    disabled={!canSaveMaterials}
                    loading={materials.save.isPending}
                    aria-keyshortcuts="Control+S Meta+S"
                    onClick={() => void saveMaterials()}
                  >
                    保存材料
                  </Button>
                </div>
                {formError && (
                  <Text size="sm" role="alert">
                    {formError}
                  </Text>
                )}
              </>
            )}
          </TabsContent>

          <TabsContent value="build" className="overflow-y-auto px-1">
            {formError && (
              <Text role="status" size="sm" tone="muted">
                {formError}
              </Text>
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

          <TabsContent value="proposal" className="overflow-y-auto px-1">
            <div className="grid min-w-0 gap-3">
              <div className="grid gap-2">
                <label htmlFor={knowledgeId} className="text-fg-2 text-sm">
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
              <Text size="sm" tone="muted">
                知识点、难度、出题目标及选中的 AI 提案会发送给 OpenAI。
              </Text>
              <div className="flex flex-wrap justify-end gap-2">
                {revision ? (
                  <Button variant="ghost" onClick={() => setRevision(undefined)}>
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
                >
                  {revision ? '生成修订提案' : '生成 AI 提案'}
                </Button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="jobs" className="overflow-y-auto px-1">
            <div className="grid min-w-0 gap-4">
              {jobs.isPending ? <Text size="sm">正在加载出题任务…</Text> : null}
              {jobs.error ? (
                <Text role="alert" size="sm">
                  {apiErrorMessage(jobs.error, '无法加载出题任务。')}
                </Text>
              ) : null}
              {jobs.isSuccess && jobs.data.length === 0 ? (
                <AsyncState
                  size="inline"
                  variant="empty"
                  title="还没有出题任务。"
                  action={
                    isDraft ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          onClick={() => {
                            switchView('build');
                            buildTab.current?.focus();
                          }}
                        >
                          填写构建计划
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            switchView('proposal');
                            proposalTab.current?.focus();
                          }}
                        >
                          创建 AI 提案
                        </Button>
                      </div>
                    ) : undefined
                  }
                >
                  {null}
                </AsyncState>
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
                    label: `${item.kind === 'BUILD' ? '验题构建' : 'AI 提案'} · ${statuses[item.status]} · ${new Date(item.createdAt).toLocaleString()}`,
                  }))}
                />
              ) : null}
              {id && detail.isPending ? <Text size="sm">正在加载任务结果…</Text> : null}
              {detail.error ? (
                <Text role="alert" size="sm">
                  {apiErrorMessage(detail.error, '无法读取任务。')}
                </Text>
              ) : null}
              {job ? (
                <>
                  <Text role="status" size="sm">
                    {job.kind === 'BUILD' && job.status === 'SUCCEEDED'
                      ? job.appliedAt
                        ? '测试数据已应用'
                        : '验题完成 · 测试数据尚未应用'
                      : statuses[job.status]}
                    {job.stage !== 'QUEUED' && job.stage !== 'COMPLETE'
                      ? ` · ${stages[job.stage]}`
                      : null}{' '}
                    · 第 {job.attempt} 次尝试
                  </Text>
                  {detail.data?.errorCode ? (
                    <Text size="sm" className="text-danger">
                      {errorMessages[detail.data.errorCode]}
                    </Text>
                  ) : null}
                  {stale && job.appliedAt === null ? (
                    <Text size="sm" tone="muted">
                      题目已保存新修改，应用前请重新验题。
                    </Text>
                  ) : null}
                  {result ? (
                    <div className="grid min-w-0 gap-2">
                      {result.testcaseCount == null ? null : (
                        <Text size="sm">{result.testcaseCount} 个测试点</Text>
                      )}
                      {result.testDataDigest ? (
                        <details className="text-fg-meta min-w-0 text-xs">
                          <summary className="cursor-pointer">测试数据摘要</summary>
                          <span className="font-mono wrap-anywhere">{result.testDataDigest}</span>
                        </details>
                      ) : null}
                      {result.detail ? (
                        <Text size="sm" className="text-danger">
                          {result.detail}
                        </Text>
                      ) : null}
                      <ul className="grid gap-2">
                        {problem.allowedLanguages.map((language) => {
                          const measured = result.languages.find(
                            (item) => item.languageId === language.id,
                          );
                          const readiness = check?.languages?.find(
                            (item) => item.languageId === language.id,
                          );
                          const missing = readiness?.checks.filter((item) => !item.passed);
                          return (
                            <li key={language.id} className="grid gap-1">
                              <Text size="sm">
                                {language.displayName} ·{' '}
                                {measured?.status === 'PASSED'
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
                              </Text>
                              {missing?.map((item) => (
                                <Text key={item.code} size="sm" tone="muted">
                                  {item.message}
                                </Text>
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
                        <Text size="sm">
                          {apiErrorMessage(compare.error, '无法比对测试数据。')}
                        </Text>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void compare.refetch()}
                        >
                          重新比对
                        </Button>
                      </div>
                    ) : verifiedComparison ? (
                      <ProblemBuildComparison value={verifiedComparison} />
                    ) : (
                      <Text size="sm">正在核对测试数据…</Text>
                    ))}
                  {proposal ? (
                    <div className="grid min-w-0 gap-3">
                      <Text>{proposal.title}</Text>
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
                        <Text size="sm" tone="muted">
                          此提案的代码模式与当前题目不同。
                        </Text>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {detail.data?.reportAvailable ? (
                      <a
                        className="text-fg-2 hover:text-foreground text-sm underline"
                        href={authoringReportPath(problem.id, job.id)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        查看报告
                      </a>
                    ) : null}
                    {isActive(job.status) ? (
                      <Button
                        variant="secondary"
                        loading={change.isPending}
                        onClick={() => change.mutate({ id: job.id, action: 'cancel' })}
                      >
                        取消任务
                      </Button>
                    ) : null}
                    {(job.status === 'FAILED' || job.status === 'CANCELLED') &&
                    job.attempt < 5 &&
                    !stale ? (
                      <Button
                        variant="secondary"
                        disabled={Boolean(disabledReason)}
                        loading={change.isPending}
                        onClick={() => change.mutate({ id: job.id, action: 'retry' })}
                      >
                        重试
                      </Button>
                    ) : null}
                    {result?.testDataDigest && job.status === 'SUCCEEDED' && !job.appliedAt ? (
                      <Button
                        disabled={!canApply}
                        onClick={() => {
                          if (!verifiedComparison) return;
                          setReviewed({
                            id: job.id,
                            digest: verifiedComparison.actualDigest,
                            baseline: verifiedComparison.expectedDigest,
                            version: problem.rowVersion,
                          });
                          setConfirmed('apply');
                        }}
                      >
                        应用到草稿
                      </Button>
                    ) : null}
                    {job.appliedAt ? (
                      <Button variant="secondary" onClick={onCalibrate}>
                        进入标定
                      </Button>
                    ) : null}
                    {proposal ? (
                      <>
                        <Button
                          variant="secondary"
                          disabled={Boolean(disabledReason)}
                          onClick={() => {
                            setRevision({ id: job.id, instructions: '' });
                            setView('proposal');
                          }}
                        >
                          修订提案
                        </Button>
                        <Button disabled={!canAdopt} onClick={() => setConfirmed('adopt')}>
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
              ? '应用验题产物'
              : '采用 AI 提案'
        }
        description={
          confirmed === 'discard'
            ? '将重新载入当前题目已保存的标程、生成方案和限额建议。'
            : confirmed === 'apply'
              ? problem.testData
                ? '将替换草稿的当前测试数据。若内容变化，旧标定将过期。'
                : '将把验题产物用作草稿的测试数据。'
              : '将替换当前草稿的题面、样例、语言配置和本次构建计划。'
        }
        confirmLabel={
          confirmed === 'discard' ? '放弃修改' : confirmed === 'apply' ? '应用到草稿' : '采用提案'
        }
        loading={apply.isPending}
        confirmDisabled={confirmed === 'apply' && !sameReview}
        onConfirm={async () => {
          if (confirmed === 'discard') {
            setLoadedPlan(undefined);
            materials.edit(undefined);
            materials.query.refetch();
          } else if (confirmed === 'apply' && sameReview && reviewed) {
            await apply.mutateAsync({ id: reviewed.id, digest: reviewed.digest });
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
