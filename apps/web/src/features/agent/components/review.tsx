import { Button, Chip, Disclosure, Modal, Spinner, Typography } from '@heroui/react';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Paperclip, ShieldCheck } from 'lucide-react';
import { z } from 'zod';

import { CopyButton } from '@/components/copy-button';
import { StatusAlert } from '@/components/status-alert';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import { ProblemCandidateFiles } from '@/features/problems/components/problem-candidate-files';
import { useAuthoringCandidate } from '@/features/problems/hooks/use-authoring-candidate';
import type { AgentAction, AgentBot, AgentConfig, AgentDetail } from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';
import { applyModeValues } from '@/generated/states';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries } from '../api/agent-api';
import {
  generationAvailable,
  generationReview,
  isDirectTool,
  testDataReview,
} from '../api/test-data';
import { referenceHint } from '../artifact-reference';
import { refreshChat } from '../hooks/use-chat';
import { DataVerificationReview, dataVerificationReview } from './data-verification-review';
import { DriverReview, driverReview } from './driver-review';
import { GenerationReview } from './generation-review';
import { LanguageReview, languageReview } from './language-review';
import { DataVersions, Fields, modes, parseObject, TextBlock } from './operation-fields';
import { StatementEdit } from './statement-edit';
import { DirectTestData } from './test-data-review';
import { actionLabels } from './tool-history';

export type ReviewTarget = { type: 'action'; id: string } | { type: 'artifact'; id: string };

type Props = {
  target: ReviewTarget;
  bot: AgentBot;
  state: AgentDetail;
  config: AgentConfig;
  close: () => void;
  attach: (id: string) => void;
  fillRevision: (problemId: string) => void;
};

const candidateSpec = z.object({
  problemId: z.string().uuid(),
  jobId: z.string().uuid(),
  mode: z.enum(applyModeValues),
  testDataDigest: z.string().regex(/^[a-f0-9]{64}$/),
  count: z.number().int().min(1).max(authoringLimits.buildCases),
  previous: z.number().int().nonnegative(),
  verified: z.boolean(),
});

function ProblemLink({ action }: { action: AgentAction }) {
  if (!action.problemId) return null;
  const panel =
    action.tool === 'testdata_apply' ||
    action.tool === 'testdata_verify' ||
    (action.tool === 'testdata_generate' && !action.jobId) ||
    isDirectTool(action.tool)
      ? 'test-data'
      : action.jobId
        ? 'authoring'
        : action.tool === 'calibration_run' || action.tool === 'problem_set_limits'
          ? 'calibration'
          : action.tool === 'problem_set_languages' || action.tool === 'problem_verify_driver'
            ? 'languages'
            : undefined;
  return (
    <Link
      to="/admin/problems/$problemId"
      params={{ problemId: action.problemId }}
      target="_blank"
      rel="noopener noreferrer"
      search={panel ? { panel } : {}}
      className="text-foreground focus-visible:outline-focus text-sm underline underline-offset-4"
    >
      打开题目工作台
    </Link>
  );
}

function InspectAction({ state, config, target, close, bot, fillRevision }: Props) {
  const id = target.id;
  const owner = useAdminId();
  const client = useQueryClient();
  const chat = state.conversation.id;
  const active = state.actions.find((item) => item.id === id);
  // 撤销是独立操作，原编辑的完成时间不变。会话收到更新时重读撤销状态。
  const version =
    active?.tool === 'problem_update_public' && active.status === 'SUCCEEDED'
      ? String(state.conversation.revision)
      : active?.updatedAt;
  const query = agentQueries.action(owner, chat, id, version);
  const detail = useQuery(query);
  const mutationKey = ['agent-decision', owner, chat, id, active?.digest];
  const conflicts = useMutationState({
    filters: { mutationKey, status: 'error', exact: true },
    select: (m) => m.state.error instanceof ApiError && m.state.error.status === 409,
  });
  const decide = useMutation({
    mutationKey,
    networkMode: 'always',
    mutationFn: ({ approve, digest }: { approve: boolean; digest: string }) =>
      agentApi.decide(owner, chat, id, { approve, digest }),
    onSuccess: close,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: query.queryKey });
      void refreshChat(client, owner, chat);
    },
  });
  const data = detail.data;
  const action = data?.action;
  const tool = config.tools.find((t) => t.name === (action ?? active)?.tool);
  const pending =
    bot.enabled &&
    action?.id === id &&
    action?.status === 'PENDING' &&
    action.digest &&
    action.digest === active?.digest &&
    active?.status === 'PENDING';
  const stale = conflicts.includes(true);
  const args = data ? parseObject(data.arguments) : undefined;
  const requestId = z.uuid().safeParse(args?.problemId).data;
  const failedEdit =
    action?.status === 'FAILED' &&
    (action.tool === 'problem_update' || action.tool === 'problem_update_public');
  const baseline = data?.baseline ? parseObject(data.baseline) : undefined;
  const result = data?.result ? parseObject(data.result) : undefined;
  const direct = (action && isDirectTool(action.tool)) || (active && isDirectTool(active.tool));
  const generating = action?.tool === 'testdata_generate' || active?.tool === 'testdata_generate';
  const matches =
    action &&
    action.id === id &&
    action.tool === active?.tool &&
    action.problemId === active.problemId;
  const plan =
    generating && matches ? generationReview(action.problemId, args, baseline) : undefined;
  const review = direct && matches ? testDataReview(action, args, baseline, result) : undefined;
  const generationBlocked =
    !generationAvailable(config.sandboxEnabled, tool) ||
    bot.autonomy === 'ADVISOR' ||
    !bot.tools.includes('testdata_generate');
  const replacing =
    review?.kind === 'edit' && review.request.mode === 'REPLACE' && review.data.currentCount > 0;
  // 原文通过已有管理接口直接读到审批框，决策请求始终只传摘要和选择。
  const publishing = action?.tool === 'problem_publish';
  const changingLanguages =
    action?.tool === 'problem_set_languages' || active?.tool === 'problem_set_languages';
  const languagePlan =
    changingLanguages && matches ? languageReview(action.problemId, args, baseline) : undefined;
  const verifyingDriver =
    action?.tool === 'problem_verify_driver' || active?.tool === 'problem_verify_driver';
  const verifyingData = action?.tool === 'testdata_verify' || active?.tool === 'testdata_verify';
  const verifying = verifyingDriver || verifyingData;
  const verificationPlan =
    verifyingData && matches ? dataVerificationReview(action.problemId, args, baseline) : undefined;
  const driverPlan =
    verifyingDriver && matches ? driverReview(action.problemId, args, baseline) : undefined;
  const verificationBlocked =
    !generationAvailable(config.sandboxEnabled, tool) ||
    bot.autonomy === 'ADVISOR' ||
    !bot.tools.includes(verifyingData ? 'testdata_verify' : 'problem_verify_driver');
  const settingLimits = action?.tool === 'problem_set_limits';
  const applying = !!pending && action?.tool === 'testdata_apply';
  const targetData =
    applying && args?.problemId === action?.problemId
      ? candidateSpec.safeParse({
          ...args,
          count: baseline?.candidateCount,
          previous: baseline?.currentCount,
          verified: baseline?.verified,
        }).data
      : undefined;
  const preview = useAuthoringCandidate(
    targetData?.problemId ?? '',
    targetData?.jobId ?? '',
    targetData?.testDataDigest ?? '',
    targetData?.count ?? 0,
    !!targetData,
    owner,
  );
  return (
    <>
      <Modal.Header>
        <Modal.Heading>{tool?.label ?? action?.summary ?? '操作记录'}</Modal.Heading>
      </Modal.Header>
      <Modal.Body className="grid gap-4">
        {detail.isPending && <Spinner aria-label="读取操作" />}
        {detail.isError && (
          <div className="grid gap-2">
            <ErrorNotice message={apiErrorMessage(detail.error, '无法读取操作。')} />
            {!stale && !decide.isError && (
              <Button
                variant="secondary"
                size="sm"
                isPending={detail.isFetching}
                onPress={() => void detail.refetch()}
              >
                重新读取操作
              </Button>
            )}
          </div>
        )}
        {data && action && !detail.isError && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Chip color={pending ? 'warning' : 'default'} variant="soft" size="sm">
                {actionLabels[action.status]}
              </Chip>
              <Typography type="body-sm" color="muted">
                {new Date(action.createdAt).toLocaleString()}
                {!verifying && ` · 第 ${action.attemptNo} 次`}
              </Typography>
              <ProblemLink action={action} />
            </div>
            {pending && changingLanguages && languagePlan && (
              <StatusAlert
                variant="warning"
                title={`将保存 ${languagePlan.languages.length} 门语言的配置`}
              >
                同名语言会更新，其他语言保持不变。
              </StatusAlert>
            )}
            {pending && verifying && verificationBlocked && (
              <ErrorNotice message="沙箱不可用或验证权限已变更，不能批准。" />
            )}
            {pending && !direct && !generating && !changingLanguages && !verifying && (
              <StatusAlert
                variant="warning"
                title={
                  targetData
                    ? `${modes.get(targetData.mode)} · ${targetData.count} 组候选`
                    : publishing
                      ? '通过检查后，所有人都能看到这道题'
                      : settingLimits
                        ? '批准后将更新当前测试数据的运行限制'
                        : '批准后将执行此操作'
                }
              >
                {targetData ? (
                  <>
                    {targetData.verified ? '已通过独立验题。' : '候选数据未独立验题。'}
                    {targetData.previous > 0 &&
                      (targetData.mode === 'REPLACE'
                        ? `将替换当前全部 ${targetData.previous} 组数据。`
                        : `当前有 ${targetData.previous} 组数据。`)}
                    {targetData.previous > 0 && '数据变更后需重新确认运行限制。'}
                  </>
                ) : (
                  (tool?.description ?? action.summary)
                )}
              </StatusAlert>
            )}
            {action.status === 'SUCCEEDED' && action.approved === null && !action.digest && (
              <Typography type="body-sm" color="muted">
                自动执行
              </Typography>
            )}
            {!direct && !generating && data.edit && (
              <StatementEdit actionId={action.id} bot={bot} edit={data.edit} />
            )}
            {action.decidedAt && (
              <Typography type="body-sm" color="muted">
                {new Date(action.decidedAt).toLocaleString()} ·{' '}
                {action.approved ? '人工批准' : '已拒绝'}
              </Typography>
            )}
            {action.status !== 'PENDING' &&
              !(review && action.status === 'SUCCEEDED') &&
              !(verificationPlan && result) && (
                <Typography type="body-sm">{action.summary}</Typography>
              )}
            {failedEdit && (
              <Typography type="body-sm" color="muted" className="wrap-anywhere">
                请核对题目范围和当前权限，也可以先让助手只生成修订建议。
              </Typography>
            )}
            {!direct && !verifying && data.result && (
              <Disclosure>
                <Disclosure.Heading>
                  <Button size="sm" slot="trigger" variant="secondary">
                    执行结果
                    <Disclosure.Indicator />
                  </Button>
                </Disclosure.Heading>
                <Disclosure.Content>
                  <Disclosure.Body className="min-w-0 pt-3">
                    <TextBlock text={result ? JSON.stringify(result, null, 2) : data.result} />
                  </Disclosure.Body>
                </Disclosure.Content>
              </Disclosure>
            )}
            {applying &&
              (targetData ? (
                <div className="grid min-w-0 gap-2">
                  <Typography type="h6">核对候选数据</Typography>
                  <ProblemCandidateFiles
                    preview={preview}
                    onRefresh={() => {
                      void preview.retry();
                      void refreshChat(client, owner, chat);
                    }}
                  />
                </div>
              ) : (
                <ErrorNotice message="无法核对当前候选，请拒绝并重新生成操作。" />
              ))}
            {verifyingData ? (
              verificationPlan ? (
                <DataVerificationReview
                  key={action.id}
                  plan={verificationPlan}
                  result={result}
                  jobId={action.jobId}
                />
              ) : pending ? (
                <ErrorNotice message="无法核对程序、数据或验证范围，不能批准。请拒绝并重新生成。" />
              ) : null
            ) : verifyingDriver ? (
              driverPlan ? (
                <DriverReview
                  key={action.id}
                  plan={driverPlan}
                  result={result}
                  displayName={
                    state.runs
                      .find((run) => run.id === action.runId)
                      ?.workspace?.languages.find(
                        (row) => row.languageId === driverPlan.request.languageId,
                      )?.displayName ?? driverPlan.request.languageId
                  }
                />
              ) : pending ? (
                <ErrorNotice message="无法核对驱动、对照解或测试数据版本，不能批准。请拒绝并重新生成。" />
              ) : null
            ) : changingLanguages ? (
              languagePlan ? (
                <LanguageReview review={languagePlan} />
              ) : pending ? (
                <ErrorNotice message="无法核对题目与语言配置，不能批准。请拒绝并重新生成。" />
              ) : null
            ) : generating ? (
              plan ? (
                <GenerationReview
                  key={action.id}
                  plan={plan}
                  pending={!!pending && !generationBlocked}
                />
              ) : (
                <ErrorNotice message="无法核对生成方案与题目版本。请让助手重新生成方案。" />
              )
            ) : direct ? (
              review ? (
                <DirectTestData key={action.id} review={review} />
              ) : pending ? (
                <ErrorNotice message="测试点变更与操作记录不符，无法批准。请拒绝并重新生成操作。" />
              ) : action.status === 'SUCCEEDED' ? (
                <ErrorNotice message="无法核对这次操作的测试点明细。" />
              ) : null
            ) : targetData && baseline ? (
              <DataVersions
                values={{
                  problemId: targetData.problemId,
                  rowVersion: baseline.rowVersion,
                  jobId: targetData.jobId,
                  attempt: baseline.attempt,
                  当前数据指纹: baseline.testDataDigest ?? '尚无数据',
                  候选数据指纹: targetData.testDataDigest,
                }}
              />
            ) : (
              <>
                {data.baseline && (
                  <div className="border-separator grid min-w-0 gap-2 rounded-xl border p-3">
                    <Typography type="h6">执行前核对</Typography>
                    {baseline ? <Fields values={baseline} /> : <TextBlock text={data.baseline} />}
                  </div>
                )}
                {args ? (
                  Object.keys(args).length > 0 && (
                    <Fields values={args} build={action.tool === 'authoring_build'} />
                  )
                ) : (
                  <TextBlock text={data.arguments} />
                )}
              </>
            )}
          </>
        )}
      </Modal.Body>
      <Modal.Footer className="flex-wrap gap-2">
        {pending && generating && generationBlocked && (
          <Typography type="body-sm" role="status" className="w-full">
            当前环境或 Bot 权限不允许运行生成方案。
            {bot.tools.includes('artifact_create') && '可让助手先保存程序草稿。'}
          </Typography>
        )}
        {pending && !config.enabled && (
          <Typography type="body-sm" role="status" className="w-full">
            {config.tasksEnabled
              ? '模型连接不可用，暂时无法批准。'
              : '任务服务未启用，暂时无法批准。'}
          </Typography>
        )}
        {(stale || decide.isError) && (
          <div className="grid w-full gap-2">
            <ErrorNotice
              message={
                stale
                  ? '当前版本已变化，本次决定未生效。请核对最新记录，不要重复批准旧提案。'
                  : apiErrorMessage(decide.error, '操作结果未确认，请核对最新记录。')
              }
            />
            <Button
              size="sm"
              variant="secondary"
              isPending={detail.isFetching}
              onPress={() => {
                void Promise.all([detail.refetch(), refreshChat(client, owner, chat)]).then(
                  ([record]) => {
                    if (record.isSuccess) decide.reset();
                  },
                );
              }}
            >
              核对最新记录
            </Button>
          </div>
        )}
        <Button slot="close" size="sm" variant="ghost" isDisabled={decide.isPending}>
          {pending ? '稍后' : '关闭'}
        </Button>
        {failedEdit && action.id === id && !detail.isError && requestId && config.enabled && (
          <Button size="sm" variant="secondary" onPress={() => fillRevision(requestId)}>
            填入修订要求
          </Button>
        )}
        {pending && action.digest && (
          <>
            <Button
              variant="danger-soft"
              size="sm"
              isPending={decide.isPending && !decide.variables.approve}
              isDisabled={
                decide.isPending ||
                (decide.isError && !stale) ||
                detail.isError ||
                detail.isFetching
              }
              onPress={() => decide.mutate({ approve: false, digest: action.digest! })}
            >
              拒绝
            </Button>
            <Button
              size="sm"
              variant={replacing ? 'danger' : 'primary'}
              isPending={decide.isPending && decide.variables.approve}
              isDisabled={
                !config.enabled ||
                stale ||
                decide.isError ||
                decide.isPending ||
                detail.isError ||
                detail.isFetching ||
                !args ||
                action.tool !== active.tool ||
                (verifying &&
                  (verificationBlocked ||
                    !(driverPlan || verificationPlan) ||
                    data?.result !== null)) ||
                (changingLanguages &&
                  (!languagePlan ||
                    data?.result !== null ||
                    !bot.tools.includes('problem_set_languages') ||
                    bot.autonomy === 'ADVISOR')) ||
                (generating && (generationBlocked || !plan || data?.result !== null)) ||
                (direct && (review?.kind !== 'edit' || data?.result !== null)) ||
                (applying && !preview.pair)
              }
              onPress={() => decide.mutate({ approve: true, digest: action.digest! })}
            >
              <ShieldCheck aria-hidden className="hidden sm:block" />
              {publishing
                ? '批准公开'
                : settingLimits
                  ? '批准设置限制'
                  : verifying
                    ? '批准验证'
                    : changingLanguages
                      ? '批准保存语言'
                      : generating
                        ? '批准生成'
                        : replacing
                          ? '批准整套替换'
                          : '批准执行'}
            </Button>
          </>
        )}
      </Modal.Footer>
    </>
  );
}
function InspectArtifact({ state, target, attach, bot, config }: Props) {
  const owner = useAdminId();
  const { data, error, isPending, refetch, isFetching } = useQuery(
    agentQueries.artifact(owner, state.conversation.id, target.id),
  );
  return (
    <>
      <Modal.Header>
        <Modal.Heading className="wrap-anywhere">
          {data?.artifact.title ?? '查看产物'}
        </Modal.Heading>
      </Modal.Header>
      <Modal.Body>
        {isPending && <Spinner aria-label="读取产物" />}
        {error && (
          <>
            <ErrorNotice message={apiErrorMessage(error, '无法读取产物。')} />
            <Button size="sm" isPending={isFetching} onPress={() => void refetch()}>
              重试读取
            </Button>
          </>
        )}
        {data && (
          <Typography type="body-sm" color="muted" className="wrap-anywhere">
            {new Date(data.artifact.createdAt).toLocaleString()} ·{' '}
            {state.runs.find((r) => r.id === data.artifact.runId)?.objective ?? '本次对话'}
          </Typography>
        )}
        {data && <TextBlock text={data.content} />}
      </Modal.Body>
      <Modal.Footer className="flex-wrap">
        <Button slot="close" variant="ghost">
          关闭
        </Button>
        {data && !error && data.artifact.id === target.id && (
          <>
            {[...data.content].length > 12000 && (
              <Typography type="body-sm" className="text-warning-soft-foreground w-full">
                {referenceHint(
                  data.content,
                  bot.tools.includes('artifact_read') &&
                    config.tools.some((t) => t.name === 'artifact_read'),
                )}
              </Typography>
            )}
            <CopyButton label="复制内容" value={data.content} />
            {bot.enabled && (
              <Button onPress={() => attach(data.artifact.id)}>
                <Paperclip aria-hidden />
                附加到消息
              </Button>
            )}
          </>
        )}
      </Modal.Footer>
    </>
  );
}
export function Review(props: Props) {
  return (
    <Modal.Backdrop
      isOpen
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog>
          {props.target.type === 'action' ? (
            <InspectAction {...props} />
          ) : (
            <InspectArtifact {...props} />
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
