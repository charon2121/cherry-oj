import { Button, buttonVariants } from '@heroui/react';
import { useMutation } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';

import { listProblems } from '@/features/problems/api/problems-api';
import type { AgentWorkspace } from '@/generated/api';

import { problemStatus } from '../run-state';

type Props = {
  problemId: string;
  workspace: AgentWorkspace | undefined;
  published: boolean;
};

export function ProblemReceipt({ problemId, workspace, published }: Props) {
  const navigate = useNavigate();
  const checked = workspace?.problemId === problemId && workspace.checkedAt ? workspace : undefined;
  const visible = checked?.published ?? published;
  // 回看历史时 slug 和公开状态可能已变化。只在点击时精确查询，不逐条加载历史题目。
  const open = useMutation({
    mutationFn: async () => {
      const { items } = await listProblems({ problemId, size: 1, sort: 'UPDATED_DESC' });
      const match = items.find((item) => item.problemId === problemId);
      if (match)
        await navigate({ to: '/problems/$slug', params: { slug: match.slug }, search: {} });
      return !!match;
    },
  });
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-10">
      {checked && (
        <span className="text-muted text-sm text-balance break-keep tabular-nums">
          {problemStatus(checked)}
        </span>
      )}
      <Link
        to="/admin/problems/$problemId"
        params={{ problemId }}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonVariants({ variant: 'secondary', size: 'sm' })}
      >
        {visible ? '题目工作台' : '打开草稿'}
        <ArrowUpRight aria-hidden />
      </Link>
      {checked?.ready && checked.published && checked.limitsReady && checked.testcaseCount > 0 && (
        <Button size="sm" isPending={open.isPending} onPress={() => open.mutate()}>
          {open.isError ? '重试打开' : '去作答'}
        </Button>
      )}
      {(open.isError || open.data === false) && (
        <span role="alert" className="text-danger-soft-foreground text-sm">
          {open.isError ? '无法查询当前题目' : '题目已不在公开题库中'}
        </span>
      )}
    </div>
  );
}
