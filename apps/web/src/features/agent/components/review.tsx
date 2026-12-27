import { Button, Chip, Disclosure, Modal, Spinner, Typography } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Paperclip, ShieldCheck } from 'lucide-react';
import { z } from 'zod';

import { CopyButton } from '@/components/copy-button';
import { StatusAlert } from '@/components/status-alert';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import { ProblemCandidateFiles } from '@/features/problems/components/problem-candidate-files';
import { useAuthoringCandidate } from '@/features/problems/hooks/use-authoring-candidate';
import type { AgentAction, AgentConfig, AgentDetail } from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';
import { applyModeValues } from '@/generated/states';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries } from '../api/agent-api';
import { refreshChat } from '../hooks/use-chat';
import { actionLabels } from './tool-history';

export type ReviewTarget = { type: 'action'; id: string } | { type: 'artifact'; id: string };

type Props = {
  target: ReviewTarget;
  state: AgentDetail;
  config: AgentConfig;
  close: () => void;
  attach: (id: string) => void;
};

const labels = new Map(
  Object.entries({
    codeMode: '代码模式',
    languageId: '语言',
    id: '编号',
    runId: '任务编号',
    objective: '目标',
    status: '状态',
    parentId: '上级任务',
    steps: '模型调用次数',
    inputTokens: '输入 Token',
    outputTokens: '输出 Token',
    createdAt: '创建时间',
    updatedAt: '更新时间',
    languageDigest: '语言配置指纹',
    effectiveLimits: '当前生效限制',
    problemId: '题目编号',
    jobId: '构建任务',
    rowVersion: '题目版本',
    attempt: '构建次数',
    testDataDigest: '数据指纹',
    configuration: '配置指纹',
    calibrationId: '限制记录',
    currentCount: '当前测试点',
    candidateCount: '候选测试点',
    verified: '独立验题',
    buildDigest: '构建内容指纹',
    mode: '操作模式',
    instruction: '任务',
    dueAt: '执行时间',
    source: '代码',
    text: '内容',
    expectedOutput: '期望输出',
    input: '输入',
    draft: '题目内容',
    request: '标定参数',
    slug: '题目标识',
    title: '题名',
    difficulty: '难度',
    statementMarkdown: '题目描述',
    inputDescriptionMarkdown: '输入说明',
    outputDescriptionMarkdown: '输出说明',
    constraintsMarkdown: '数据范围',
    hintMarkdown: '提示',
    tags: '标签',
    samples: '样例',
    starterCode: '初始代码',
    judgeTemplate: '评测驱动',
    limits: '运行限制',
    cases: '测试点',
    referenceSource: '标程',
    generatorSource: '生成器',
    validatorSource: '校验器',
    oracleSource: '独立解法',
    answerLanguageId: '答案语言',
    languages: '语言配置',
    cpuNs: 'CPU 时间（ns）',
    clockNs: '墙钟时间（ns）',
    memoryBytes: '内存（字节）',
    kind: '限制类型',
  }),
);
const modes = new Map(
  Object.entries({
    APPEND: '追加',
    REPLACE: '整套替换',
    UPDATE_OUTPUTS: '只更新同名测试点的输出',
    ANSWERS_ONLY: '只生成答案',
  }),
);

const candidateSpec = z.object({
  problemId: z.string().uuid(),
  jobId: z.string().uuid(),
  mode: z.enum(applyModeValues),
  testDataDigest: z.string().regex(/^[a-f0-9]{64}$/),
  count: z.number().int().min(1).max(authoringLimits.buildCases),
  previous: z.number().int().nonnegative(),
  verified: z.boolean(),
});

function parseObject(value: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    return;
  }
}
function dataText(value: unknown) {
  if (value === null || value === undefined) return '未设置';
  if (typeof value === 'string' && value.trim()) return value;
  return JSON.stringify(value, null, 2);
}
function TextBlock({ text }: { text: string }) {
  return (
    <pre className="bg-default text-default-foreground min-w-0 overflow-auto rounded-xl p-3 text-sm leading-6 wrap-anywhere whitespace-pre-wrap">
      {text}
    </pre>
  );
}

function Fields({
  values,
  build = false,
  nested = false,
}: {
  values: Record<string, unknown>;
  build?: boolean;
  nested?: boolean;
}) {
  return (
    <dl className="grid min-w-0 gap-3">
      {Object.entries(values).map(([name, value]) => {
        const group =
          !nested &&
          typeof value === 'string' &&
          (['draft', 'request'].includes(name) || (build && name === 'input'))
            ? parseObject(value)
            : undefined;
        const text =
          name === 'mode' && typeof value === 'string'
            ? (modes.get(value) ?? value)
            : name === 'verified' && typeof value === 'boolean'
              ? value
                ? '已通过'
                : '未验证'
              : dataText(value);
        return (
          <div key={name} className="grid min-w-0 gap-1">
            <dt className="text-muted text-sm wrap-anywhere">
              {build && name === 'input' ? '构建参数' : (labels.get(name) ?? name)}
            </dt>
            <dd className="min-w-0">
              {group ? (
                <div className="border-separator border-l-2 pl-3">
                  <Fields nested values={group} />
                </div>
              ) : text.includes('\n') || text.length > 100 ? (
                <TextBlock text={text} />
              ) : (
                <p className="text-sm wrap-anywhere whitespace-pre-wrap">{text}</p>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function ProblemLink({ action }: { action: AgentAction }) {
  if (!action.problemId) return null;
  const panel =
    action.tool === 'testdata_apply'
      ? 'test-data'
      : action.jobId
        ? 'authoring'
        : action.tool === 'calibration_run'
          ? 'calibration'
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

function InspectAction({ state, config, target, close }: Props) {
  const id = target.id;
  const owner = useAdminId();
  const client = useQueryClient();
  const chat = state.conversation.id;
  const active = state.actions.find((item) => item.id === id);
  const query = agentQueries.action(owner, chat, id, active?.updatedAt);
  const detail = useQuery(query);
  const decide = useMutation({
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
    action?.id === id &&
    action?.status === 'PENDING' &&
    action.digest &&
    action.digest === active?.digest &&
    active?.status === 'PENDING';
  const stale = decide.error instanceof ApiError && decide.error.status === 409;
  const args = data ? parseObject(data.arguments) : undefined;
  const baseline = data?.baseline ? parseObject(data.baseline) : undefined;
  const result = data?.result ? parseObject(data.result) : undefined;
  // 原文通过已有管理接口直接读到审批框，决策请求始终只传摘要和选择。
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
          <ErrorNotice message={apiErrorMessage(detail.error, '无法读取操作。')} />
        )}
        {data && action && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Chip color={pending ? 'warning' : 'default'} variant="soft" size="sm">
                {actionLabels[action.status]}
              </Chip>
              <Typography type="body-sm" color="muted">
                {new Date(action.createdAt).toLocaleString()} · 第 {action.attemptNo} 次
              </Typography>
              <ProblemLink action={action} />
            </div>
            {pending && (
              <StatusAlert
                variant="warning"
                title={
                  targetData
                    ? `${modes.get(targetData.mode)} · ${targetData.count} 组候选`
                    : '批准后将执行此操作'
                }
              >
                {targetData ? (
                  <>
                    {targetData.verified ? '已通过独立验题。' : '仅生成答案，未独立验题。'}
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
            {action.decidedAt && (
              <Typography type="body-sm" color="muted">
                {new Date(action.decidedAt).toLocaleString()} ·{' '}
                {action.approved ? '已批准' : '已拒绝'}
              </Typography>
            )}
            {action.status !== 'PENDING' && (
              <Typography type="body-sm">{action.summary}</Typography>
            )}
            {data.result && (
              <div className="grid min-w-0 gap-2">
                <Typography type="h6">执行结果</Typography>
                <TextBlock text={result ? JSON.stringify(result, null, 2) : data.result} />
              </div>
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
            {targetData && baseline ? (
              <Disclosure>
                <Disclosure.Heading>
                  <Button slot="trigger" variant="ghost" className="w-full justify-between">
                    题目版本与数据指纹
                    <Disclosure.Indicator />
                  </Button>
                </Disclosure.Heading>
                <Disclosure.Content>
                  <Disclosure.Body>
                    <Fields
                      values={{
                        problemId: targetData.problemId,
                        rowVersion: baseline.rowVersion,
                        jobId: targetData.jobId,
                        attempt: baseline.attempt,
                        当前数据指纹: baseline.testDataDigest ?? '尚无数据',
                        候选数据指纹: targetData.testDataDigest,
                      }}
                    />
                  </Disclosure.Body>
                </Disclosure.Content>
              </Disclosure>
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
        {pending && !config.enabled && (
          <Typography type="body-sm" role="status" className="w-full">
            {config.tasksEnabled
              ? '模型连接不可用，暂时无法批准。'
              : '任务服务未启用，暂时无法批准。'}
          </Typography>
        )}
        {decide.isError && (
          <div className="w-full">
            <ErrorNotice message={apiErrorMessage(decide.error, '操作未生效，请重新核对。')} />
          </div>
        )}
        <Button slot="close" size="sm" variant="ghost" isDisabled={decide.isPending}>
          {pending ? '稍后' : '关闭'}
        </Button>
        {pending && action.digest && (
          <>
            <Button
              variant="danger-soft"
              size="sm"
              isPending={decide.isPending && !decide.variables.approve}
              isDisabled={decide.isPending}
              onPress={() => decide.mutate({ approve: false, digest: action.digest! })}
            >
              拒绝
            </Button>
            <Button
              size="sm"
              isPending={decide.isPending && decide.variables.approve}
              isDisabled={
                !config.enabled ||
                stale ||
                decide.isPending ||
                detail.isError ||
                !args ||
                (applying && !preview.pair)
              }
              onPress={() => decide.mutate({ approve: true, digest: action.digest! })}
            >
              <ShieldCheck aria-hidden className="hidden sm:block" />
              批准执行
            </Button>
          </>
        )}
      </Modal.Footer>
    </>
  );
}
function InspectArtifact({ state, target, attach }: Props) {
  const owner = useAdminId();
  const { data, error, isPending } = useQuery(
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
        {error && <ErrorNotice message={apiErrorMessage(error, '无法读取产物。')} />}
        {data && <TextBlock text={data.content} />}
      </Modal.Body>
      <Modal.Footer className="flex-wrap">
        <Button slot="close" variant="ghost">
          关闭
        </Button>
        {data && (
          <>
            <CopyButton label="复制内容" value={data.content} />
            <Button onPress={() => attach(data.artifact.id)}>
              <Paperclip aria-hidden />
              附加到消息
            </Button>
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
