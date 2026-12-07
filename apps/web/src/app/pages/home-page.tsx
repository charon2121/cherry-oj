import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, LayoutDashboard } from 'lucide-react';

import { AsyncState } from '@/components/ui/async-state';
import { Button, buttonVariants } from '@/components/ui/button';
import { InlineNotice } from '@/components/ui/inline-notice';
import { Container } from '@/components/ui/layout';
import { linkVariants } from '@/components/ui/link';
import { SearchInput } from '@/components/ui/search-input';
import { Heading, Text } from '@/components/ui/typography';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import { listProblems, problemKeys } from '@/features/problems/api/problems-api';
import { DifficultyBadge } from '@/features/problems/components/difficulty-icon';
import { defaultProblemCatalogSearch } from '@/features/problems/lib/problem-catalog-search';

const recentSearch = { ...defaultProblemCatalogSearch, size: 3 };

export function HomePage() {
  const session = useQuery(sessionQueryOptions());
  const user = !session.isError && session.data?.authenticated ? session.data.user : undefined;
  const isAdmin =
    user?.role === 'ADMIN' && user.status === 'ACTIVE' && !user.passwordChangeRequired;
  const navigate = useNavigate();

  return (
    <Container width="wide" className="max-w-[76rem] space-y-7 pt-5 pb-8 sm:space-y-9 sm:pt-9">
      {user?.passwordChangeRequired ? (
        <InlineNotice variant="warning" title="首次登录需要修改密码">
          <Link to="/account/password" className={linkVariants()}>
            修改密码
          </Link>
        </InlineNotice>
      ) : null}

      <section
        aria-labelledby="home-title"
        className="border-border bg-panel rounded-card relative grid min-w-0 items-center overflow-hidden border md:grid-cols-[minmax(0,1fr)_minmax(0,0.93fr)]"
      >
        <div className="z-10 min-w-0 px-5 pt-7 sm:px-8 sm:pt-8 md:py-8 lg:px-11">
          <Heading
            id="home-title"
            level={1}
            size="3xl"
            className="font-heading sm:text-display-lg text-pretty lg:text-4xl"
          >
            <span className="block">算法练习</span>
            <span className="block">与在线评测</span>
          </Heading>
          <Text tone="secondary" className="mt-3 max-w-[28rem] leading-relaxed sm:mt-4">
            读题、写代码、验证样例，在同一个工作台提交并查看判题结果。
          </Text>
          <div className="mt-5 flex flex-wrap items-center gap-2 sm:mt-6 sm:gap-3">
            <Link
              to="/problems"
              search={defaultProblemCatalogSearch}
              className={buttonVariants({ size: 'lg' })}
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
          <form
            role="search"
            aria-label="搜索公开题目"
            className="border-border-soft bg-background rounded-field mt-4 flex max-w-96 min-w-0 items-center gap-1.5 border p-1 sm:mt-5"
            onSubmit={(event) => {
              event.preventDefault();
              const keyword = new FormData(event.currentTarget).get('keyword');
              const q = typeof keyword === 'string' ? keyword.trim() : '';
              void navigate({
                to: '/problems',
                search: { ...defaultProblemCatalogSearch, ...(q ? { q } : {}) },
              });
            }}
          >
            <SearchInput
              aria-label="题目标题或标识"
              name="keyword"
              maxLength={100}
              placeholder="搜索题目标题或标识"
              containerClassName="flex-1 bg-transparent px-2.5 hover:bg-transparent"
            />
            <Button type="submit" variant="ghost" size="sm">
              搜索
            </Button>
          </form>
        </div>
        <div
          aria-hidden="true"
          className="flex min-w-0 items-center justify-center px-6 md:px-3 lg:px-8"
        >
          <img
            src="/art/algorithm-study.webp"
            alt=""
            width={960}
            height={720}
            className="pointer-events-none h-auto max-h-52 w-full max-w-md object-contain select-none sm:max-h-64 md:max-h-88 lg:max-h-96"
            decoding="async"
            fetchPriority="high"
          />
        </div>
      </section>

      <RecentProblems />
    </Container>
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
        <Heading id="home-recent" level={2} size="lg">
          最近更新
        </Heading>
        <Link
          to="/problems"
          search={defaultProblemCatalogSearch}
          className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'px-2' })}
        >
          全部题目
          <ArrowRight aria-hidden="true" />
        </Link>
      </div>
      {recent.isError ? (
        <AsyncState
          variant="error"
          size="inline"
          title="暂时无法读取最近更新"
          className="flex-row items-center"
          action={
            <Button variant="ghost" size="sm" onClick={() => void recent.refetch()}>
              重试
            </Button>
          }
        >
          {null}
        </AsyncState>
      ) : recent.isPending ? (
        <AsyncState
          variant="loading"
          size="inline"
          title="正在读取题目…"
          progressLabel="正在读取题目…"
          className="flex-row items-center"
        >
          {null}
        </AsyncState>
      ) : problems.length === 0 ? (
        <AsyncState
          variant="empty"
          size="inline"
          title="暂时没有公开题目"
          className="flex-row items-center"
        >
          {null}
        </AsyncState>
      ) : (
        <ul className="grid min-w-0 gap-2.5 md:grid-cols-3">
          {problems.map((problem) => (
            <li key={problem.problemId} className="min-w-0">
              <Link
                to="/problems/$slug"
                params={{ slug: problem.slug }}
                className="group border-border bg-panel hover:border-border-strong hover:bg-surface-hover focus-visible:outline-ring duration-fast rounded-card flex min-h-19 items-center gap-3 border px-3.5 py-3 text-left no-underline transition-colors focus-visible:outline-1 focus-visible:outline-offset-[-1px] motion-reduce:transition-none sm:px-4"
              >
                <span className="min-w-0 flex-1">
                  <span className="text-foreground font-heading text-15 block leading-snug wrap-anywhere">
                    {problem.title}
                  </span>
                  <span className="text-fg-meta mt-1 block truncate font-mono text-xs">
                    {problem.slug}
                  </span>
                </span>
                <DifficultyBadge difficulty={problem.difficulty} className="shrink-0" />
                <ArrowRight
                  className="text-fg-meta group-hover:text-foreground size-3.5 shrink-0"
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
