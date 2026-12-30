import type {
  AgentAction,
  AgentRun,
  AgentTool,
  AgentWorkspace,
  AgentWorkspaceLanguage,
} from '@/generated/api';
import { driverLimits } from '@/generated/states';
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
  const work = roots.filter((r) => r.workspace);
  if (work.length === 1 && roots.length > 1) return '正在回复';
  const [only] = roots;
  if (only?.workspace && roots.length === 1 && !pending.some((a) => a.runId === only.id))
    return only.workspace.waiting?.reason || only.workspace.progress || '正在处理';
  if (roots.length > 1) return `${roots.length} 个任务进行中`;
  return only && !pending.some((a) => a.runId === only.id) ? runLabels[only.status] : '';
}
// 仅已完成且有业务核对结果的出题工作可收起失败提示，原尝试仍保留在详情里。
export function hasVerifiedDelivery(run: AgentRun | undefined) {
  if (run?.status !== 'COMPLETED') return false;
  const ws = run.workspace;
  if (!ws?.checkedAt || !ws.problemId || ws.waiting) return false;
  if (ws.dataVerification && !ws.dataVerification.passed) return false;
  if (
    ws.languages.some(({ driverVerification: v }) => v && v.attempts > 0 && v.status !== 'PASSED')
  )
    return false;
  switch (ws.delivery) {
    case 'GENERAL':
      return !!ws.dataVerification?.passed;
    case 'DRAFT':
      return !ws.published;
    case 'TEST_DATA':
      return ws.testcaseCount > 0;
    case 'READY':
    case 'PUBLISHED':
      return (
        (ws.delivery === 'READY' || ws.published) &&
        ws.ready &&
        ws.limitsReady &&
        ws.testcaseCount > 0 &&
        ws.languages.every(
          (item) =>
            item.ready && (!item.driverVerification || item.driverVerification.status === 'PASSED'),
        )
      );
  }
}
// 只折叠明确的查询。写入、审批和已移出目录的操作均保留在摘要里。
export function foldedQuery(action: AgentAction, tools: AgentTool[], run?: AgentRun) {
  if (action.tool === 'condition_wait') return false;
  if (action.approved !== null || action.digest !== null) return false;
  const superseded =
    action.status === 'CANCELLED' &&
    hasVerifiedDelivery(run) &&
    !!run?.workspace?.requirements.length;
  return (
    (action.status === 'SUCCEEDED' || superseded) &&
    tools.find((tool) => tool.name === action.tool)?.approval === false
  );
}

export function exceptions(actions: AgentAction[], delivered = false) {
  const failed = actions.filter((a) => a.status === 'FAILED');
  const edits = failed.every(
    (a) => a.tool === 'problem_update' || a.tool === 'problem_update_public',
  );
  const rejected = actions.filter((a) => a.status === 'REJECTED').length;
  const cancelled = actions.filter((a) => a.status === 'CANCELLED').length;
  return [
    failed.length &&
      (delivered
        ? `已交付，过程中有 ${failed.length} 次尝试未成功`
        : `${failed.length} 次${edits ? '修改' : '操作'}未完成`),
    rejected && `${rejected} 次拒绝`,
    cancelled && `${cancelled} 次取消`,
  ]
    .filter(Boolean)
    .join(' · ');
}
export const deliveryLabels: Record<AgentWorkspace['delivery'], string> = {
  GENERAL: '完成工作',
  DRAFT: '保存草稿',
  TEST_DATA: '保存测试数据',
  READY: '通过公开检查',
  PUBLISHED: '公开并可作答',
};

export function languageStatus(item: AgentWorkspaceLanguage) {
  if (!item.ready) return item.reason ?? '待核对';
  const check = item.driverVerification;
  if (!check) return '就绪';
  const score = check.total ? ` · ${check.passed}/${check.total}` : '';
  const round = check.attempts ? ` · 第\u00a0${check.attempts}\u00a0轮` : '';
  const exhausted = check.attempts >= driverLimits.attempts ? ' · 已达上限' : '';
  switch (check.status) {
    case 'PASSED':
      return `已通过${score}${round || ' · 复用上次结果'}`;
    case 'BLOCKED':
      return `验证受阻${score}${round}${exhausted}`;
    case 'PENDING':
      return check.attempts ? '驱动待复验' : '驱动待验证';
    case 'FAILED':
      return `未通过${score}${round}${exhausted}`;
  }
}

export function problemStatus(workspace: AgentWorkspace) {
  if (!workspace.checkedAt) return '正在核对题目';
  const count = workspace.testcaseCount;
  if (!count) return '尚无正式测试数据';
  const cases = `${count}\u00a0组测试数据`;
  if (workspace.languages.length) {
    const ready = workspace.languages.filter((item) => item.ready).length;
    const total = workspace.languages.length;
    if (ready < total) return `${cases} · ${ready}/${total}\u00a0门语言就绪`;
    const checks = workspace.languages.flatMap((item) => item.driverVerification ?? []);
    if (checks.length) {
      const verified = checks.filter((check) => check.status === 'PASSED').length;
      if (verified < checks.length) {
        if (checks.every((check) => check.status === 'BLOCKED'))
          return `${cases} · 驱动暂时无法验证`;
        return `${cases} · 驱动验证通过 ${verified}/${checks.length}`;
      }
      if (workspace.ready && verified === total)
        return `${cases} · ${total} 门驱动已通过 · ${workspace.published ? '已公开' : '待公开'}`;
    }
    if (workspace.ready && total > 1)
      return `${cases} · ${total}\u00a0门语言就绪 · ${workspace.published ? '已公开' : '待公开'}`;
  }
  if (!workspace.limitsReady) return `${cases} · 待设运行限制`;
  if (!workspace.ready) return `${cases} · 未通过公开检查`;
  return `${cases} · ${workspace.published ? '已公开' : '待公开'}`;
}
