import { Button, buttonVariants, Typography } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, LayoutDashboard } from 'lucide-react';
import { useState } from 'react';

import { FormField } from '@/components/form-field';
import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import { StatusAlert } from '@/components/status-alert';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import { listProblems, problemKeys } from '@/features/problems/api/problems-api';
import {
  DifficultyBadge,
  DifficultyIcon,
  difficultyLabel,
} from '@/features/problems/components/difficulty-icon';
import { defaultProblemCatalogSearch } from '@/features/problems/lib/problem-catalog-search';
import { problemKeywordError } from '@/lib/problem-keyword';

const recentSearch = { ...defaultProblemCatalogSearch, size: 6 };

export function HomePage() {
  const session = useQuery(sessionQueryOptions());
  const user = !session.isError && session.data?.authenticated ? session.data.user : undefined;
  const isAdmin =
    user?.role === 'ADMIN' && user.status === 'ACTIVE' && !user.passwordChangeRequired;
  const navigate = useNavigate();
  const [keyword, setKeyword] = useState('');
  const keywordError = problemKeywordError(keyword);

  return (
    <div className="mx-auto grid w-full max-w-7xl items-start gap-7 px-4 py-7 sm:px-8 sm:py-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16 lg:py-16">
      {user?.passwordChangeRequired ? (
        <div className="lg:col-span-2">
          <StatusAlert variant="warning" title="首次登录需要修改密码">
            <Link
              to="/account/password"
              className="text-accent-soft-foreground underline underline-offset-4"
            >
              修改密码
            </Link>
          </StatusAlert>
        </div>
      ) : null}

      <section aria-labelledby="home-title" className="min-w-0 lg:sticky lg:top-24 lg:pt-2">
        <div className="min-w-0">
          <Typography type="h1" id="home-title" className="text-pretty max-sm:text-3xl">
            <span>算法练习</span>
            <span className="text-muted mt-2 block text-sm font-normal tracking-normal">
              在线评测 · 选择一道题开始练习
            </span>
          </Typography>
          <form
            role="search"
            aria-label="搜索公开题目"
            className="mt-5 flex min-w-0 items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (keywordError) return;
              const q = keyword.trim();
              void navigate({
                to: '/problems',
                search: { ...defaultProblemCatalogSearch, ...(q ? { q } : {}) },
              });
            }}
          >
            <FormField compact label="题目标题或标识" error={keywordError} className="flex-1">
              <SearchInput
                name="keyword"
                placeholder="搜索题目标题或标识"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </FormField>
            <Button type="submit" variant="primary" isDisabled={!!keywordError}>
              搜索
            </Button>
          </form>
          <nav aria-label="按难度练习" className="mt-3 flex flex-wrap gap-2">
            {(['EASY', 'MEDIUM', 'HARD'] as const).map((difficulty) => (
              <Link
                key={difficulty}
                to="/problems"
                search={{ ...defaultProblemCatalogSearch, difficulty }}
                className={buttonVariants({ variant: 'outline', className: 'min-w-0 flex-1 px-2' })}
              >
                <span aria-hidden="true">
                  <DifficultyIcon difficulty={difficulty} />
                </span>
                {difficultyLabel(difficulty)}
              </Link>
            ))}
          </nav>
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4">
            <Link
              to="/problems"
              search={defaultProblemCatalogSearch}
              className={buttonVariants({ size: 'md', variant: 'ghost' })}
            >
              浏览题库
              <ArrowRight aria-hidden="true" />
            </Link>
            {isAdmin ? (
              <Link to="/admin" className={buttonVariants({ variant: 'ghost', size: 'md' })}>
                <LayoutDashboard aria-hidden="true" />
                管理中心
              </Link>
            ) : null}
          </div>
        </div>
      </section>

      <RecentProblems />
    </div>
  );
}

function RecentProblems() {
  const recent = useQuery({
    queryKey: problemKeys.publicList(recentSearch),
    queryFn: ({ signal }) => listProblems(recentSearch, signal),
  });
  const problems = recent.data?.items.slice(0, recentSearch.size) ?? [];

  return (
    <section aria-labelledby="home-recent" className="min-w-0">
      <div className="mb-2.5 flex min-w-0 items-center justify-between gap-2 sm:mb-3">
        <Typography
          type="h5"
          id="home-recent"
          render={({ children, ...props }) => <h2 {...props}>{children}</h2>}
        >
          最近更新
        </Typography>
        <Link
          to="/problems"
          search={defaultProblemCatalogSearch}
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}
        >
          全部题目
          <ArrowRight aria-hidden="true" />
        </Link>
      </div>
      {recent.isError ? (
        <RequestState
          variant="error"
          size="inline"
          title="暂时无法读取最近更新"
          className="flex-row items-center"
          action={
            <Button size="sm" variant="ghost" onPress={() => void recent.refetch()}>
              重试
            </Button>
          }
        >
          {null}
        </RequestState>
      ) : recent.isPending ? (
        <RequestState
          variant="loading"
          size="inline"
          title="正在读取题目…"
          progressLabel="正在读取题目…"
          className="flex-row items-center"
        >
          {null}
        </RequestState>
      ) : problems.length === 0 ? (
        <RequestState
          variant="empty"
          size="inline"
          title="暂时没有公开题目"
          className="flex-row items-center"
        >
          {null}
        </RequestState>
      ) : (
        <ul className="grid min-w-0 divide-y border-y">
          {problems.map((problem) => (
            <li key={problem.problemId} className="min-w-0">
              <Link
                to="/problems/$slug"
                params={{ slug: problem.slug }}
                className="group hover:bg-surface-secondary focus-visible:outline-focus flex min-h-18 items-center gap-3 px-2 py-3 text-left no-underline transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-1px] motion-reduce:transition-none sm:px-4"
              >
                <span className="min-w-0 flex-1">
                  <span className="text-foreground block text-sm leading-snug font-semibold wrap-anywhere">
                    {problem.title}
                  </span>
                  <span className="text-muted mt-1 block truncate text-xs">
                    {problem.tags.length ? problem.tags.join(' · ') : problem.slug}
                  </span>
                </span>
                <DifficultyBadge difficulty={problem.difficulty} className="shrink-0" />
                <ArrowRight
                  className="text-muted group-hover:text-foreground size-3.5 shrink-0"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
