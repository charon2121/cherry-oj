import { Button, cn, Skeleton, Typography } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { Circle, CircleCheck, CircleDashed } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';

import { rowTarget } from '@/components/problem-results';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import type { ProblemProgress, ProblemSummary } from '@/generated/api';

import { catalogProgressQuery } from '../api/catalog-progress';
import type { ProblemSearch } from '../api/problems-api';
import { codeModeLabels } from '../lib/code-mode';
import { problemCatalogRowAnchor } from '../lib/problem-catalog-search';
import { CatalogPreview } from './catalog-preview';
import { DifficultyBadge } from './difficulty-icon';
import { CatalogTags, ConfiguredLanguages } from './problem-metadata';
import { problemResultKeyboardProps } from './problem-result-keyboard';

export const CatalogRows = memo(function CatalogRows({
  items,
  search,
  hasCatalogContext,
  busy,
  updating,
}: {
  items: readonly ProblemSummary[];
  search: ProblemSearch;
  hasCatalogContext: boolean;
  busy: boolean;
  updating: boolean;
}) {
  const returnRow = useRef<HTMLAnchorElement>(null);
  const restoredAnchor = useRef('');
  const rowAnchor = useLocation({ select: (location) => location.hash });

  // 返回的游标可能需要重新请求，等该批次的目标行实际挂载后再交还焦点。
  useEffect(() => {
    if (!rowAnchor) {
      restoredAnchor.current = '';
      return;
    }
    const row = returnRow.current;
    if (updating || !row || restoredAnchor.current === rowAnchor) return;
    restoredAnchor.current = rowAnchor;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  }, [rowAnchor, items, updating]);

  const session = useQuery({
    ...sessionQueryOptions(),
    refetchInterval: (query) => (query.state.data?.authenticated ? 15_000 : false),
  });
  const user = session.isSuccess && session.data.authenticated ? session.data.user : undefined;
  const userId = user?.status === 'ACTIVE' && !user.passwordChangeRequired ? user.id : undefined;
  const ids = items.map((item) => item.problemId);
  const progress = useQuery(catalogProgressQuery(userId, ids));
  const columns = cn(
    'grid min-w-0 items-center gap-x-4 px-3 sm:px-5',
    userId
      ? 'lg:grid-cols-[minmax(0,2.2fr)_5rem_4rem_minmax(0,1.25fr)_4.5rem_minmax(0,1fr)_2rem]'
      : 'lg:grid-cols-[minmax(0,2.2fr)_4rem_minmax(0,1.25fr)_4.5rem_minmax(0,1fr)_2rem]',
  );
  return (
    <section
      aria-label="题目列表"
      aria-busy={busy}
      data-records=""
      inert={updating}
      aria-hidden={updating || undefined}
      className="transition-opacity duration-150 aria-hidden:opacity-60 motion-reduce:transition-none"
    >
      {userId && progress.isError ? (
        <div className="border-separator flex flex-wrap items-center gap-2 border-b px-3 py-2 sm:px-5">
          <Typography type="body-sm" role="alert">
            暂时无法获取作答进度
          </Typography>
          <Button
            size="sm"
            variant="outline"
            onPress={() => void progress.refetch()}
            isPending={progress.isFetching}
          >
            重试
          </Button>
        </div>
      ) : null}
      <div
        aria-hidden="true"
        className={cn(
          columns,
          'border-separator text-muted border-b py-3 text-xs font-medium max-lg:hidden',
        )}
      >
        <span>题目</span>
        {userId ? <span>我的进度</span> : null}
        <span>难度</span>
        <span>标签</span>
        <span>模式</span>
        <span>配置语言</span>
        <span className="text-center">预览</span>
      </div>
      <ul className="divide-separator divide-y">
        {items.map((problem) => {
          const anchor = problemCatalogRowAnchor(problem.slug);
          const progressId = 'progress-' + problem.problemId;
          const status = progress.isSuccess ? progress.data.get(problem.problemId) : undefined;
          return (
            <li
              key={problem.problemId}
              data-record-row=""
              className={cn(
                columns,
                'relative gap-y-1 py-2 max-lg:grid-cols-[minmax(0,1fr)_auto] lg:py-2.5',
                'hover:bg-surface-secondary has-[:focus-visible]:bg-surface-secondary transition-colors motion-reduce:transition-none',
                'hover:[&_.text-muted]:text-foreground/75 has-[:focus-visible]:[&_.text-muted]:text-foreground/75',
              )}
            >
              <Link
                {...problemResultKeyboardProps}
                id={anchor}
                ref={rowAnchor === anchor ? returnRow : undefined}
                to="/problems/$slug"
                params={{ slug: problem.slug }}
                search={hasCatalogContext ? { catalog: search } : {}}
                aria-describedby={userId ? progressId : undefined}
                className={cn(
                  rowTarget,
                  'min-w-0 scroll-mt-16 text-sm font-semibold wrap-anywhere max-lg:text-base',
                )}
              >
                {problem.title}
              </Link>
              <div className="text-muted col-span-full flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pb-1 text-xs lg:contents">
                {userId ? (
                  <div id={progressId}>
                    {status ? (
                      <ProgressLabel status={status} />
                    ) : progress.isPending ? (
                      <>
                        <Skeleton className="h-3 w-14 rounded" />
                        <span className="sr-only">正在加载进度</span>
                      </>
                    ) : (
                      <span>
                        —<span className="sr-only">进度未知</span>
                      </span>
                    )}
                  </div>
                ) : null}
                <div>
                  <DifficultyBadge difficulty={problem.difficulty} />
                </div>
                {problem.tags.length ? (
                  <CatalogTags tags={problem.tags} />
                ) : (
                  <span className="max-lg:hidden">—</span>
                )}
                <span>{codeModeLabels[problem.codeMode]}</span>
                <ConfiguredLanguages languages={problem.allowedLanguages} />
              </div>
              <CatalogPreview problem={problem} items={items} search={search} />
            </li>
          );
        })}
      </ul>
    </section>
  );
});

const progressLabels = {
  SOLVED: { label: '已通过', Icon: CircleCheck, color: 'text-success-soft-foreground' },
  ATTEMPTED: { label: '已尝试', Icon: CircleDashed, color: 'text-warning-soft-foreground' },
  UNATTEMPTED: { label: '未作答', Icon: Circle, color: 'text-muted' },
};

function ProgressLabel({ status }: { status: ProblemProgress['status'] }) {
  const { label, Icon, color } = progressLabels[status];
  return (
    <span className={cn('flex items-center gap-1.5 font-medium', color)}>
      <Icon aria-hidden="true" className="size-4" />
      {label}
    </span>
  );
}
