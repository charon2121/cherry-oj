import { Button, cn, Disclosure, Typography } from '@heroui/react';
import { Wrench } from 'lucide-react';
import { useState } from 'react';

import type { AgentAction, AgentRun, AgentTool } from '@/generated/api';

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
  run,
  inspect,
}: {
  actions: AgentAction[];
  tools: AgentTool[];
  run?: AgentRun;
  inspect: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  // 接口按创建时间和编号倒序。只在本轮内部编号，避免新记录到达时重排旧序号。
  const rows = actions.map((action, index) => ({ action, ordinal: actions.length - index }));
  const visible = expanded
    ? rows
    : rows.filter(
        ({ action }) =>
          action.status !== 'SUCCEEDED' ||
          action.approved !== null ||
          // 只折叠目录中明确无需审批的成功调用。查询也能带题号，自主写入也能没有审批摘要。
          tools.find((tool) => tool.name === action.tool)?.approval !== false,
      );
  function record({ action, ordinal }: (typeof rows)[number]) {
    const label = tools.find((t) => t.name === action.tool)?.label ?? action.tool;
    const time = callTime.format(new Date(action.createdAt));
    const status = actionLabels[action.status];
    return (
      <Button
        key={action.id}
        variant="ghost"
        className="min-w-0 justify-start gap-1.5"
        onPress={() => inspect(action.id)}
        aria-label={`${label} · ${status} · 记录 ${ordinal}`}
        aria-description={time}
      >
        <span className="text-muted text-xs font-normal tabular-nums">#{ordinal}</span>
        <span className="min-w-0 truncate">{label}</span>
        <span
          className={cn(
            'text-muted ml-auto shrink-0 text-xs font-normal',
            action.status === 'FAILED' && 'text-danger-soft-foreground',
            action.status === 'SUCCEEDED' && 'text-success-soft-foreground',
          )}
        >
          {status}
        </span>
      </Button>
    );
  }
  return (
    <div className="grid min-w-0 gap-1">
      {!expanded && visible.map(record)}
      <Disclosure isExpanded={expanded} onExpandedChange={setExpanded}>
        <Disclosure.Heading>
          <Button slot="trigger" variant="ghost" size="sm" className="w-full min-w-0 justify-start">
            <Wrench aria-hidden />
            {actions.length ? `工具调用 · ${actions.length}` : '模型用量'}
            {run && actions.length > 0 && ' 与用量'}
            <Disclosure.Indicator className="ml-auto" />
          </Button>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body className="grid min-w-0 gap-1">
            {run && (
              <Typography type="body-sm" color="muted" className="tabular-nums">
                {run.steps} 次模型调用 · 输入 {run.inputTokens.toLocaleString()} / 输出{' '}
                {run.outputTokens.toLocaleString()} Token
              </Typography>
            )}
            {expanded && visible.map(record)}
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    </div>
  );
}
