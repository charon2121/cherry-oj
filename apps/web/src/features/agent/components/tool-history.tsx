import { Button, cn, Disclosure } from '@heroui/react';
import { Wrench } from 'lucide-react';
import { useState } from 'react';

import type { AgentAction, AgentTool } from '@/generated/api';

const callTime = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hour12: false });

export const actionLabels: Record<AgentAction['status'], string> = {
  PENDING: '待审批',
  READY: '等待执行',
  RUNNING: '执行中',
  WAITING: '等待结果',
  SUCCEEDED: '已完成',
  REJECTED: '已拒绝',
  CANCELLED: '已取消',
  FAILED: '未完成',
};

export function ToolHistory({
  actions,
  tools,
  inspect,
}: {
  actions: AgentAction[];
  tools: AgentTool[];
  inspect: (id: string) => void;
}) {
  // 会话会返回所有历史任务，首次展开时才挂载该任务的明细。
  const [opened, setOpened] = useState(false);
  const failures = actions.filter((action) => action.status === 'FAILED').length;
  return (
    <Disclosure onExpandedChange={() => setOpened(true)}>
      <Disclosure.Heading>
        <Button slot="trigger" variant="ghost" size="sm" className="w-full min-w-0 justify-start">
          <Wrench aria-hidden />
          工具调用 · {actions.length}
          {failures > 0 && <span className="text-danger-soft-foreground">{failures} 项未完成</span>}
          <Disclosure.Indicator className="ml-auto" />
        </Button>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="grid min-w-0 gap-1">
          {opened &&
            actions.map((action) => {
              const label = tools.find((tool) => tool.name === action.tool)?.label ?? action.tool;
              const time = callTime.format(new Date(action.createdAt));
              return (
                <Button
                  key={action.id}
                  variant="ghost"
                  className="min-w-0 justify-start"
                  onPress={() => inspect(action.id)}
                  aria-label={`${label} · ${actionLabels[action.status]}`}
                  aria-description={time}
                >
                  <time
                    dateTime={action.createdAt}
                    className="text-muted text-xs font-normal tabular-nums"
                  >
                    {time}
                  </time>
                  <span className="truncate">{label}</span>
                  <span
                    className={cn(
                      'text-muted ml-auto text-xs font-normal',
                      action.status === 'FAILED' && 'text-danger-soft-foreground',
                      action.status === 'SUCCEEDED' && 'text-success-soft-foreground',
                    )}
                  >
                    {actionLabels[action.status]}
                  </span>
                </Button>
              );
            })}
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
