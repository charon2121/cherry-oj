import type { AgentAction, AgentRun } from '@/generated/api';
export const runLabels: Record<AgentRun['status'], string> = {
  READY: '等待处理',
  RUNNING: '处理中',
  WAITING: '等待结果',
  COMPLETED: '本轮已结束',
  CANCELLED: '已停止',
  FAILED: '本轮未完成',
};
export function isActive(run: AgentRun) {
  return run.status === 'READY' || run.status === 'RUNNING' || run.status === 'WAITING';
}
export function activityLabel(roots: AgentRun[], pending: AgentAction[]) {
  const [only] = roots;
  if (roots.length > 1) return `${roots.length} 个任务进行中`;
  return only && !pending.some((a) => a.runId === only.id) ? runLabels[only.status] : '';
}
// 按本轮的实际尝试计数，后一次成功不能证明补救了哪一次失败。
export function exceptions(actions: AgentAction[]) {
  const failed = actions.filter((a) => a.status === 'FAILED');
  const edits = failed.every(
    (a) => a.tool === 'problem_update' || a.tool === 'problem_update_public',
  );
  const rejected = actions.filter((a) => a.status === 'REJECTED').length;
  const cancelled = actions.filter((a) => a.status === 'CANCELLED').length;
  return [
    failed.length && `${failed.length} 次${edits ? '修改' : '操作'}未完成`,
    rejected && `${rejected} 次拒绝`,
    cancelled && `${cancelled} 次取消`,
  ]
    .filter(Boolean)
    .join(' · ');
}
export function assignment(before: string[] | undefined, runId: string | null) {
  if (!before?.length) return '';
  if (!runId) return '已受理，任务归属待核对';
  if (before.includes(runId)) return before.length === 1 ? '已补充到原任务' : '已补充到已有任务';
  return '已归入另一任务，原任务状态请看对话详情';
}
