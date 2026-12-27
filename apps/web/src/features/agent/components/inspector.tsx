import { Button, Drawer, Tabs, Typography } from '@heroui/react';
import { Paperclip, Square } from 'lucide-react';
import { useState } from 'react';

import type { AgentAction, AgentBot, AgentConfig, AgentDetail, AgentRun } from '@/generated/api';

import { Memories, Reminders } from './preferences';
import { Review, type ReviewTarget } from './review';
import { ApprovalRow, ArtifactRow } from './timeline';
import { ToolHistory } from './tool-history';

type Tab = 'tasks' | 'artifacts' | 'memory' | 'triggers';
export type Inspector = { type: 'activity'; tab: Tab } | ReviewTarget;
const labels: Record<AgentRun['status'], string> = {
  READY: '等待处理',
  RUNNING: '处理中',
  WAITING: '等待结果',
  COMPLETED: '已完成',
  CANCELLED: '已停止',
  FAILED: '未完成',
};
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
  config: AgentConfig;
  close: () => void;
  stop: (run: string) => void;
  stopping: boolean;
  attach: (id: string) => void;
};

function Tasks({
  state,
  config,
  stop,
  stopping,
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
  const ordered = [
    ...state.runs.filter((run) => approvals.has(run.id)),
    ...state.runs.filter((run) => !approvals.has(run.id)),
  ];
  return (
    <div className="divide-separator grid min-w-0 divide-y">
      {ordered.map((run) => {
        const active =
          run.status === 'READY' || run.status === 'WAITING' || run.status === 'RUNNING';
        const parent = run.parentId && runs.get(run.parentId);
        const pending = approvals.get(run.id);
        const history = actions.get(run.id);
        return (
          <article key={run.id} className="grid min-w-0 gap-2 py-4 first:pt-0">
            <div className="flex items-center justify-between gap-2">
              <Typography type="body-sm" color="muted" className="min-w-0 truncate">
                {pending ? '待审批' : labels[run.status]} ·{' '}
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
                  isDisabled={stopping}
                  onPress={() => stop(run.id)}
                >
                  <Square aria-hidden />
                  停止
                </Button>
              )}
            </div>
            {parent && (
              <Typography type="body-sm" color="muted" className="truncate">
                上级任务 · {parent.objective}
              </Typography>
            )}
            <p className="text-sm font-medium wrap-anywhere whitespace-pre-wrap">{run.objective}</p>
            <Typography type="body-sm" color="muted" className="tabular-nums">
              {run.steps} 次模型调用 · 输入 {run.inputTokens.toLocaleString()} / 输出{' '}
              {run.outputTokens.toLocaleString()} Token
            </Typography>
            {pending?.map((action) => (
              <ApprovalRow key={action.id} action={action} config={config} inspect={inspect} />
            ))}
            {history && (
              <ToolHistory
                actions={history}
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
                  <Tasks {...props} inspect={inspect} />
                </Tabs.Panel>
                <Tabs.Panel id="artifacts" className="grid min-w-0 gap-3 pt-5">
                  {!state.artifacts.length && (
                    <Typography type="body-sm" color="muted">
                      暂无产物
                    </Typography>
                  )}
                  {state.artifacts.map((item) => (
                    <div
                      key={item.id}
                      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1"
                    >
                      <ArtifactRow item={item} inspect={inspect} />
                      <Button
                        size="sm"
                        variant="ghost"
                        isIconOnly
                        aria-label={`附加 ${item.title}`}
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
                <Tabs.Panel id="triggers" className="pt-5">
                  <Reminders state={state} enabled={config.enabled} />
                </Tabs.Panel>
              </Tabs>
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
      {target && (
        <Review
          target={target}
          state={state}
          config={config}
          close={() => inspect(undefined)}
          attach={attach}
        />
      )}
    </>
  );
}
