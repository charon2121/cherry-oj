import { Button, Drawer, SearchField, Tabs, Typography } from '@heroui/react';
import { Paperclip, Square } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import type { AgentAction, AgentBot, AgentConfig, AgentDetail } from '@/generated/api';

import { reference } from '../artifact-reference';
import { exceptions, isActive, runLabels } from '../run-state';
import { Memories, Reminders } from './preferences';
import { Review, type ReviewTarget } from './review';
import { ApprovalRow, ArtifactRow } from './timeline';
import { ToolHistory } from './tool-history';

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
  config,
  stop,
  stopping,
  runId,
  unknownId,
  inspect,
}: Props & {
  inspect: (target: ReviewTarget) => void;
}) {
  if (!state.runs.length)
    return (
      <Typography type="body-sm" color="muted">
        暂无任务
      </Typography>
    );
  const runs = new Map(state.runs.map((run) => [run.id, run]));
  const actions = new Map<string, AgentAction[]>();
  const approvals = new Map<string, AgentAction[]>();
  for (const action of state.actions) {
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
    ...state.runs.filter((run) => approvals.has(run.id)),
    ...state.runs.filter((run) => !approvals.has(run.id)),
  ];
  return (
    <div className="divide-separator grid min-w-0 divide-y">
      {(linked ? [linked] : ordered).map((run) => {
        const active = isActive(run);
        const parent = run.parentId && runs.get(run.parentId);
        const pending = approvals.get(run.id);
        const history = actions.get(run.id);
        const outcome = exceptions(history ?? []);
        return (
          <article key={run.id} className="grid min-w-0 gap-2 py-4 first:pt-0">
            <div className="flex items-center justify-between gap-2">
              <Typography type="body-sm" color="muted" className="min-w-0 wrap-anywhere">
                {pending ? '待审批' : runLabels[run.status]} ·{' '}
                {new Date(run.createdAt).toLocaleString('zh-CN', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                  hour12: false,
                })}
              </Typography>
              {active && (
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
                  history?.some((a) => a.status === 'FAILED')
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
              <Drawer.Heading>对话详情</Drawer.Heading>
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
                  {state.runs.some(isActive) && (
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
                      <Button
                        size="sm"
                        variant="ghost"
                        isIconOnly
                        aria-label={`附加 ${reference(item)}`}
                        onPress={() => attach(item.id)}
                      >
                        <Paperclip aria-hidden />
                      </Button>
                    </div>
                  ))}
                </Tabs.Panel>
                <Tabs.Panel id="memory" className="pt-5">
                  <Memories bot={bot} />
                </Tabs.Panel>
                <Tabs.Panel id="triggers" className="min-w-0 pt-5">
                  <Reminders state={state} enabled={config.enabled} />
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
