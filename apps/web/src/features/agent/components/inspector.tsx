import { Button, Disclosure, Drawer, SearchField, Tabs, Typography } from '@heroui/react';
import { CircleAlert, CircleCheck, Paperclip, Square } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import type { AgentAction, AgentBot, AgentConfig, AgentDetail } from '@/generated/api';

import { reference } from '../artifact-reference';
import {
  deliveryLabels,
  exceptions,
  foldedQuery,
  hasVerifiedDelivery,
  isActive,
  languageStatus,
  problemStatus,
  runLabels,
} from '../run-state';
import { Memories, Reminders } from './preferences';
import { Review, type ReviewTarget } from './review';
import { ApprovalRow, ArtifactRow } from './timeline';
import { ToolHistory } from './tool-history';
import { ExecutionBreakdown, VerificationSummary } from './verification-summary';

type Tab = 'tasks' | 'artifacts' | 'memory' | 'triggers';
export type Inspector = { type: 'activity'; tab: Tab; runId?: string | undefined } | ReviewTarget;
const tabs: Record<Tab, string> = {
  tasks: '任务',
  artifacts: '产物',
  memory: '记忆',
  triggers: '提醒',
};

type Props = {
  state: AgentDetail;
  bot: AgentBot;
  tab: Tab;
  runId?: string | undefined;
  config: AgentConfig;
  close: () => void;
  stop: (run: string) => void;
  stopping: boolean;
  unknownId: string | undefined;
  recovery: ReactNode;
  attach: (id: string) => void;
  fillRevision: (problemId: string) => void;
};

function Tasks({
  state,
  bot,
  config,
  stop,
  stopping,
  runId,
  unknownId,
  inspect,
}: Props & {
  inspect: (target: ReviewTarget) => void;
}) {
  const related = new Set([...state.actions, ...state.artifacts].map((entry) => entry.runId));
  const work = state.runs.filter(
    (run) =>
      run.id === runId ||
      run.workspace ||
      run.parentId ||
      run.status !== 'COMPLETED' ||
      related.has(run.id),
  );
  if (!work.length)
    return (
      <Typography type="body-sm" color="muted">
        暂无任务
      </Typography>
    );
  const messages = new Map(
    state.messages.filter((m) => m.role === 'USER').map((m) => [m.sequence, m]),
  );
  const runs = new Map(state.runs.map((run) => [run.id, run]));
  const actions = new Map<string, AgentAction[]>();
  const approvals = new Map<string, AgentAction[]>();
  for (const action of state.actions) {
    if (!bot.enabled && action.status === 'PENDING') continue;
    const target = action.status === 'PENDING' ? approvals : actions;
    const list = target.get(action.runId);
    if (list) list.push(action);
    else target.set(action.runId, [action]);
  }
  const linked = runId && runs.get(runId);
  if (runId && !linked)
    return (
      <Typography type="body-sm" color="muted">
        当前清单中没有这项任务。
      </Typography>
    );
  const ordered = [
    ...work.filter((run) => approvals.has(run.id)),
    ...work.filter((run) => !approvals.has(run.id) && isActive(run)),
    ...work.filter((run) => !approvals.has(run.id) && !isActive(run)),
  ];
  return (
    <div className="divide-separator grid min-w-0 divide-y">
      {(linked ? [linked] : ordered).map((run) => {
        const active = isActive(run);
        const parent = run.parentId && runs.get(run.parentId);
        const pending = approvals.get(run.id);
        const history = actions.get(run.id);
        const dataCheck = run.workspace?.dataVerification;
        const sources = run.workspace?.sourceSequences ?? [];
        const onlyVerification =
          dataCheck &&
          (run.workspace?.delivery === 'TEST_DATA' || run.workspace?.delivery === 'GENERAL') &&
          !history?.some((a) => ['testdata_edit', 'testdata_apply'].includes(a.tool));
        const delivered = hasVerifiedDelivery(run);
        const outcome = exceptions(
          history?.filter((action) => !foldedQuery(action, config.tools, run)) ?? [],
          delivered,
        );
        return (
          <article key={run.id} className="grid min-w-0 gap-2 py-4 first:pt-0">
            <div className="flex items-center justify-between gap-2">
              <Typography type="body-sm" color="muted" className="min-w-0 wrap-anywhere">
                {pending ? '待审批' : delivered ? '已交付' : runLabels[run.status]} ·{' '}
                {new Date(run.createdAt).toLocaleString('zh-CN', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                  hour12: false,
                })}
              </Typography>
              {bot.enabled && active && (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`停止 · ${run.objective}`}
                  isDisabled={stopping || unknownId === run.id}
                  onPress={() => stop(run.id)}
                >
                  <Square aria-hidden />
                  停止
                </Button>
              )}
            </div>
            {outcome && (
              <Typography
                type="body-sm"
                className={
                  !delivered && history?.some((a) => a.status === 'FAILED')
                    ? 'text-danger-soft-foreground font-medium'
                    : 'text-muted'
                }
              >
                {outcome}
              </Typography>
            )}
            {run.status === 'CANCELLED' && (
              <Typography type="body-sm" color="muted">
                已提交的操作不会自动撤销。
              </Typography>
            )}
            {parent && (
              <Typography type="body-sm" color="muted" className="truncate">
                上级任务 · {parent.objective}
              </Typography>
            )}
            <p className="text-sm font-medium wrap-anywhere whitespace-pre-wrap">{run.objective}</p>
            {run.workspace && (
              <div className="bg-default text-default-foreground grid min-w-0 gap-2 rounded-xl p-3 text-sm wrap-anywhere">
                <p className="font-medium">
                  {onlyVerification ? '验证测试数据' : deliveryLabels[run.workspace.delivery]}
                </p>
                <p className="whitespace-pre-wrap">{run.workspace.plan}</p>
                {!!run.workspace.requirements.length && (
                  <ul aria-label="补充要求" className="list-disc space-y-1 pl-5">
                    {run.workspace.requirements.map((item, index) => (
                      <li key={index} className="whitespace-pre-wrap">
                        {item}
                      </li>
                    ))}
                  </ul>
                )}
                {sources.length > 0 &&
                  sources.some(
                    (n) => messages.get(n)?.text !== run.objective && messages.has(n),
                  ) && (
                    <Disclosure>
                      <Disclosure.Heading>
                        <Button slot="trigger" size="sm" variant="ghost">
                          查看原始要求
                          <Disclosure.Indicator />
                        </Button>
                      </Disclosure.Heading>
                      <Disclosure.Content>
                        <Disclosure.Body className="min-w-0 px-0">
                          <ol aria-label="原始要求" className="grid gap-2">
                            {sources.map((n) => (
                              <li key={n} className="whitespace-pre-wrap">
                                {messages.get(n)?.text ?? '这条消息还未加载'}
                              </li>
                            ))}
                          </ol>
                        </Disclosure.Body>
                      </Disclosure.Content>
                    </Disclosure>
                  )}
                {active && run.workspace.waiting && (
                  <div role="status" className="grid gap-1">
                    <span>{run.workspace.waiting.reason}</span>
                    <time className="text-muted" dateTime={run.workspace.waiting.deadline}>
                      等待至{' '}
                      {new Date(run.workspace.waiting.deadline).toLocaleString('zh-CN', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                        hour12: false,
                      })}
                    </time>
                  </div>
                )}
                {!run.workspace.waiting && !delivered && !dataCheck && run.workspace.progress && (
                  <p>{run.workspace.progress}</p>
                )}
                {dataCheck && (
                  <VerificationSummary
                    key={dataCheck.runId}
                    problemId={run.workspace.problemId}
                    result={dataCheck}
                  />
                )}
                {!onlyVerification && run.workspace.problemId && run.workspace.checkedAt && (
                  <p className="font-medium text-balance break-keep tabular-nums">
                    {problemStatus(run.workspace)}
                  </p>
                )}
                {!!run.workspace.languages.length &&
                  (!onlyVerification ||
                    run.workspace.languages.some((l) => l.driverVerification?.attempts)) && (
                    <ul aria-label="语言就绪情况" className="grid min-w-0 gap-2">
                      {run.workspace.languages.map((item) => (
                        <li key={item.languageId} className="flex min-w-0 items-start gap-2">
                          {item.ready &&
                          (!item.driverVerification ||
                            item.driverVerification.status === 'PASSED') ? (
                            <CircleCheck
                              aria-hidden
                              className="text-success mt-0.5 size-4 shrink-0"
                            />
                          ) : (
                            <CircleAlert
                              aria-hidden
                              className="text-warning mt-0.5 size-4 shrink-0"
                            />
                          )}
                          <span className="min-w-0 grow">
                            {item.displayName}
                            <span className="text-muted ml-2 text-pretty tabular-nums">
                              {languageStatus(item)}
                            </span>
                            {item.driverVerification && (
                              <ExecutionBreakdown proof={item.driverVerification} />
                            )}
                            {item.ready &&
                              (item.driverVerification?.status === 'FAILED' ||
                                item.driverVerification?.status === 'BLOCKED') &&
                              item.driverVerification.reason && (
                                <span className="text-warning-soft-foreground mt-1 block wrap-anywhere">
                                  {item.driverVerification.reason}
                                </span>
                              )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
            )}
            {pending?.map((action) => (
              <ApprovalRow key={action.id} action={action} config={config} inspect={inspect} />
            ))}
            {(history || run.steps > 0) && (
              <ToolHistory
                actions={history ?? []}
                run={run}
                tools={config.tools}
                inspect={(id) => inspect({ type: 'action', id })}
              />
            )}
          </article>
        );
      })}
    </div>
  );
}
export function ChatActivity(props: Props) {
  const { state, tab, close, attach, config, bot } = props;
  const [linked, setLinked] = useState(props.runId);
  const [filter, search] = useState('');
  const artifacts = state.artifacts.filter((item) =>
    item.title.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
  );
  const sources = new Map(state.runs.map((run) => [run.id, run.objective]));
  const [target, inspect] = useState<ReviewTarget>();
  return (
    <>
      <Drawer.Backdrop
        isOpen
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <Drawer.Content placement="right">
          <Drawer.Dialog>
            <Drawer.CloseTrigger aria-label="关闭" />
            <Drawer.Header>
              <Drawer.Heading className="min-w-0 truncate pr-6">
                对话详情 · {bot.name}
              </Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body>
              <Tabs defaultSelectedKey={tab} className="min-w-0">
                <Tabs.ListContainer>
                  <Tabs.List aria-label="对话详情" className="w-full">
                    {Object.entries(tabs).map(([id, label]) => (
                      <Tabs.Tab key={id} id={id} className="min-w-0 flex-1 px-1">
                        {label}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    ))}
                  </Tabs.List>
                </Tabs.ListContainer>
                <Tabs.Panel id="tasks" className="pt-5">
                  {props.recovery}
                  {bot.enabled && state.runs.some(isActive) && (
                    <Typography type="body-sm" color="muted">
                      停止包含其子任务，已提交的操作仍会保留。
                    </Typography>
                  )}
                  {linked && (
                    <Button size="sm" variant="secondary" onPress={() => setLinked(undefined)}>
                      查看全部任务
                    </Button>
                  )}
                  <Tasks {...props} runId={linked} inspect={inspect} />
                </Tabs.Panel>
                <Tabs.Panel id="artifacts" className="grid min-w-0 gap-3 pt-5">
                  {!state.artifacts.length && (
                    <Typography type="body-sm" color="muted">
                      暂无产物
                    </Typography>
                  )}
                  {state.artifacts.length > 5 && (
                    <SearchField value={filter} onChange={search} aria-label="筛选当前对话的产物">
                      <SearchField.Group>
                        <SearchField.SearchIcon />
                        <SearchField.Input placeholder="搜索产物标题" />
                        <SearchField.ClearButton aria-label="清除筛选" />
                      </SearchField.Group>
                    </SearchField>
                  )}
                  {state.artifacts.length > 0 && !artifacts.length && (
                    <Typography type="body-sm" color="muted">
                      没有匹配的产物，请清除筛选。
                    </Typography>
                  )}
                  {artifacts.map((item) => (
                    <div
                      key={item.id}
                      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1"
                    >
                      <div className="col-span-full grid gap-1">
                        <time className="text-muted text-xs" dateTime={item.createdAt}>
                          {new Date(item.createdAt).toLocaleString()}
                        </time>
                        {sources.has(item.runId) && (
                          <Typography className="line-clamp-2 wrap-anywhere" type="body-sm">
                            {sources.get(item.runId)}
                          </Typography>
                        )}
                      </div>
                      <ArtifactRow item={item} inspect={inspect} />
                      {bot.enabled && (
                        <Button
                          size="sm"
                          variant="ghost"
                          isIconOnly
                          aria-label={`附加 ${reference(item)}`}
                          onPress={() => attach(item.id)}
                        >
                          <Paperclip aria-hidden />
                        </Button>
                      )}
                    </div>
                  ))}
                </Tabs.Panel>
                <Tabs.Panel id="memory" className="pt-5">
                  <Memories bot={bot} />
                </Tabs.Panel>
                <Tabs.Panel id="triggers" className="min-w-0 pt-5">
                  <Reminders state={state} enabled={config.enabled} paused={!bot.enabled} />
                </Tabs.Panel>
              </Tabs>
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
      {target && (
        <Review
          bot={props.bot}
          target={target}
          state={state}
          config={config}
          close={() => inspect(undefined)}
          attach={attach}
          fillRevision={props.fillRevision}
        />
      )}
    </>
  );
}
