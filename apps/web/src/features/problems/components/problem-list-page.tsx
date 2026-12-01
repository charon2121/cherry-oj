import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RotateCcw, SlidersHorizontal, Tag } from 'lucide-react';
import { useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataList, dataListRowLinkClasses } from '@/components/ui/data-list';
import { Pill } from '@/components/ui/pill';
import { SearchInput } from '@/components/ui/search-input';
import { SelectField } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Heading, Text } from '@/components/ui/typography';
import type { ProblemSummary } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { cn } from '@/lib/utils';

import { listProblems, problemKeys, type ProblemSearch } from '../api/problems-api';
import { codeModeLabels } from '../lib/code-mode';
import { DifficultyBadge, DifficultyIcon, difficultyLabel } from './difficulty-icon';

type Props = {
  search: ProblemSearch;
  navigate: (search: ProblemSearch) => void;
};

const difficultyIconTint: Record<string, string> = {
  EASY: 'bg-success-soft',
  MEDIUM: 'bg-warning-soft',
  HARD: 'bg-danger-soft',
  UNRATED: 'bg-surface',
};

const difficultyBarColor: Record<'EASY' | 'MEDIUM' | 'HARD', string> = {
  EASY: 'bg-success',
  MEDIUM: 'bg-warning',
  HARD: 'bg-danger',
};

const difficultyBadgeTone: Record<'EASY' | 'MEDIUM' | 'HARD', 'success' | 'warning' | 'danger'> = {
  EASY: 'success',
  MEDIUM: 'warning',
  HARD: 'danger',
};

export function ProblemListPage({ search, navigate }: Props) {
  const [keyword, setKeyword] = useState(search.q ?? '');
  const [tagText, setTagText] = useState(search.tag?.join(', ') ?? '');
  const result = useQuery({
    queryKey: problemKeys.publicList(search),
    queryFn: ({ signal }) => listProblems(search, signal),
    placeholderData: keepPreviousData,
  });
  const items = result.data?.items ?? [];
  const filtered = Boolean(
    search.q || search.difficulty || search.codeMode || search.language || search.tag?.length,
  );
  // 公开接口没有平台语言列表：筛选项取本批题目开放的语言，再补上当前选中的那项，前端不写死语言名单。
  const languageOptions = new Map<string, string>();
  const tagCounts = new Map<string, number>();
  const difficultyCounts = { EASY: 0, MEDIUM: 0, HARD: 0 };
  for (const problem of items) {
    if (
      problem.difficulty === 'EASY' ||
      problem.difficulty === 'MEDIUM' ||
      problem.difficulty === 'HARD'
    ) {
      difficultyCounts[problem.difficulty] += 1;
    }
    for (const tag of problem.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
    for (const language of problem.allowedLanguages) {
      languageOptions.set(language.id, language.displayName);
    }
  }
  if (search.language && !languageOptions.has(search.language)) {
    languageOptions.set(search.language, search.language);
  }
  const popularTags = [...tagCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 10);

  const applyText = () => {
    navigate({
      ...search,
      q: keyword.trim() || undefined,
      tag: tagText
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 10),
      cursor: undefined,
    });
  };

  const clearFilters = () => {
    setKeyword('');
    setTagText('');
    navigate({ sort: 'UPDATED_DESC', size: search.size });
  };

  const toggleTagFilter = (tag: string) => {
    const active = search.tag?.includes(tag) ?? false;
    const nextTags = active ? (search.tag ?? []).filter((item) => item !== tag) : [tag];
    setTagText(nextTags.join(', '));
    navigate({
      ...search,
      tag: nextTags.length > 0 ? nextTags : undefined,
      cursor: undefined,
    });
  };

  const renderRow = (problem: ProblemSummary) => {
    const firstTag = problem.tags[0];
    const tags = problem.tags.slice(0, 2).join(' · ');
    const languages = problem.allowedLanguages.map((language) => language.displayName).join(' / ');
    return {
      leading: (
        <span
          className={cn(
            'rounded-item flex size-8 shrink-0 items-center justify-center',
            difficultyIconTint[problem.difficulty] ?? 'bg-surface',
          )}
        >
          <DifficultyIcon difficulty={problem.difficulty} />
        </span>
      ),
      title: (
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <Link
            to="/problems/$slug"
            params={{ slug: problem.slug }}
            search={{}}
            className={cn(dataListRowLinkClasses, 'font-heading truncate')}
          >
            {problem.title}
          </Link>
          <span className="text-fg-meta hidden truncate font-mono text-xs sm:inline">
            {problem.slug}
          </span>
        </span>
      ),
      trailing: (
        <>
          <DifficultyBadge difficulty={problem.difficulty} className="shrink-0" />
          <span className="flex w-36 shrink-0 items-center gap-1.5 overflow-hidden" title={tags}>
            {problem.tags.slice(0, 2).map((tag) => (
              <Badge key={tag} variant="neutral" className="max-w-20 truncate whitespace-nowrap">
                {tag}
              </Badge>
            ))}
          </span>
          <span
            className="text-fg-meta w-32 shrink-0 truncate text-right font-mono text-xs"
            title={languages}
          >
            {languages}
          </span>
        </>
      ),
      meta: (
        <>
          <span>{difficultyLabel(problem.difficulty)}</span>
          {firstTag ? (
            <span className="max-w-24 truncate" title={firstTag}>
              {firstTag}
            </span>
          ) : null}
        </>
      ),
    };
  };

  const pageState = result.isPending ? (
    <AsyncState variant="loading" size="page" title="正在加载题库…" progressLabel="正在加载题库…">
      {null}
    </AsyncState>
  ) : result.isError && !result.data ? (
    <AsyncState
      variant="error"
      size="page"
      live="assertive"
      title={isInvalidCursor(result.error) ? '题库游标已失效' : '题库暂时无法加载'}
      action={
        isInvalidCursor(result.error) ? (
          <Button variant="secondary" onClick={() => navigate({ ...search, cursor: undefined })}>
            返回首批
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => void result.refetch()}>
            <RotateCcw aria-hidden="true" />
            重试
          </Button>
        )
      }
    >
      {isInvalidCursor(result.error)
        ? '列表已发生变化，请从首批继续浏览。'
        : problemError(result.error)}
    </AsyncState>
  ) : items.length === 0 ? (
    <AsyncState
      variant="empty"
      size="page"
      title={filtered ? '没有符合筛选的题目' : '题库还没有公开题目'}
      action={
        filtered ? (
          <Button variant="secondary" onClick={clearFilters}>
            清除筛选
          </Button>
        ) : undefined
      }
    >
      {null}
    </AsyncState>
  ) : undefined;

  const summaryText =
    result.data === undefined
      ? '按难度、作答模式与编程语言筛选公开题目，点击进入编码工作台。'
      : `当前展示 ${items.length} 道公开题目${result.isFetching ? ' · 正在更新…' : ''} · 支持多语言在线自测与评测`;

  return (
    <div className="px-gutter-phone sm:px-gutter-tablet lg:px-gutter-desktop mx-auto max-w-[74rem] min-w-0 py-6 sm:py-8">
      {/* 顶部大留白标题头 + 右侧全胶囊模式分段切换（对应 HeroSpace 顶部 Today | This week 结构） */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <Heading level={1} size="2xl">
            题库
          </Heading>
          <Text size="sm" tone="muted">
            {summaryText}
          </Text>
        </div>
        <Tabs
          value={search.codeMode ?? 'ALL'}
          onValueChange={(value) =>
            navigate({
              ...search,
              codeMode: value === 'ALL' ? undefined : (String(value) as ProblemSearch['codeMode']),
              cursor: undefined,
            })
          }
        >
          <TabsList aria-label="快捷切换作答模式">
            <TabsTrigger value="ALL">全部模式</TabsTrigger>
            <TabsTrigger value="CORE">{codeModeLabels.CORE}</TabsTrigger>
            <TabsTrigger value="ACM">{codeModeLabels.ACM}</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* 主辅双栏布局：左侧搜索条卡片 + 公开题目大卡片，右侧难度分布与标签速览卡片 */}
      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_19.5rem] lg:items-start">
        <div className="min-w-0 space-y-4">
          {/* 集成搜索与筛选卡片 */}
          <div className="bg-panel shadow-subtle rounded-card flex min-w-0 flex-col gap-3 p-3.5 sm:p-4">
            <form
              className="flex min-w-0 flex-wrap items-center gap-2.5"
              onSubmit={(event) => {
                event.preventDefault();
                applyText();
              }}
            >
              <SearchInput
                aria-label="关键词"
                value={keyword}
                maxLength={100}
                placeholder="搜索题目标题或标识…"
                containerClassName="min-w-44 flex-1"
                onChange={(event) => setKeyword(event.target.value)}
              />
              <SearchInput
                aria-label="标签"
                value={tagText}
                maxLength={200}
                placeholder="标签：数组, 哈希表"
                containerClassName="w-full sm:w-52"
                onChange={(event) => setTagText(event.target.value)}
              />
              <button type="submit" className="sr-only">
                应用关键词与标签筛选
              </button>
            </form>

            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SelectField
                labelPlacement="hidden"
                label="难度"
                value={search.difficulty ?? ''}
                onValueChange={(value) =>
                  navigate({
                    ...search,
                    difficulty: (value || undefined) as ProblemSearch['difficulty'],
                    cursor: undefined,
                  })
                }
                items={[
                  { value: '', label: '全部难度' },
                  { value: 'UNRATED', label: '未评级' },
                  { value: 'EASY', label: '简单' },
                  { value: 'MEDIUM', label: '中等' },
                  { value: 'HARD', label: '困难' },
                ]}
              />
              <SelectField
                labelPlacement="hidden"
                label="语言"
                value={search.language ?? ''}
                onValueChange={(value) =>
                  navigate({ ...search, language: value || undefined, cursor: undefined })
                }
                items={[
                  { value: '', label: '全部语言' },
                  ...[...languageOptions].map(([value, label]) => ({ value, label })),
                ]}
              />
              <SelectField
                labelPlacement="hidden"
                label="模式"
                value={search.codeMode ?? ''}
                onValueChange={(value) =>
                  navigate({
                    ...search,
                    codeMode: (value || undefined) as ProblemSearch['codeMode'],
                    cursor: undefined,
                  })
                }
                items={[
                  { value: '', label: '全部模式' },
                  { value: 'ACM', label: codeModeLabels.ACM },
                  { value: 'CORE', label: codeModeLabels.CORE },
                ]}
              />
              <SelectField
                labelPlacement="hidden"
                label="排序"
                value={search.sort}
                onValueChange={(value) =>
                  navigate({ ...search, sort: value as ProblemSearch['sort'], cursor: undefined })
                }
                items={[
                  { value: 'UPDATED_DESC', label: '最近更新' },
                  { value: 'UPDATED_ASC', label: '最早更新' },
                  { value: 'TITLE_ASC', label: '标题' },
                ]}
              />
              {filtered ? (
                <Button variant="ghost" size="sm" className="ml-auto" onClick={clearFilters}>
                  清除筛选
                </Button>
              ) : null}
            </div>
          </div>

          {result.isError && result.data ? (
            <div
              role="alert"
              className="bg-panel rounded-card flex flex-wrap items-center gap-3 p-4"
            >
              <Text size="sm" className="text-danger">
                下一批加载失败，当前结果已保留。
              </Text>
              <Button size="sm" variant="secondary" onClick={() => void result.refetch()}>
                重试当前批次
              </Button>
            </div>
          ) : null}

          {pageState ?? (
            <DataList
              caption="题库"
              groups={[
                {
                  key: 'public-problems',
                  label: '公开题目',
                  count: items.length,
                  action: filtered ? (
                    <button
                      type="button"
                      className="text-fg-meta hover:text-foreground cursor-pointer text-xs transition-colors"
                      onClick={clearFilters}
                    >
                      重置条件
                    </button>
                  ) : (
                    <span className="text-fg-meta text-xs">点击进入做题</span>
                  ),
                  rows: items,
                },
              ]}
              rowKey={(problem) => problem.problemId}
              renderRow={renderRow}
              rowInteractive
              align="spread"
              aria-busy={result.isFetching || undefined}
            />
          )}

          {result.data && (search.cursor || result.data.pagination.hasMore) ? (
            <nav aria-label="题库分页" className="flex flex-wrap items-center gap-2 pt-1">
              {search.cursor ? (
                <Button
                  variant="secondary"
                  onClick={() => navigate({ ...search, cursor: undefined })}
                >
                  返回首批
                </Button>
              ) : null}
              {result.data.pagination.hasMore ? (
                <Button
                  variant="secondary"
                  disabled={result.isFetching}
                  onClick={() =>
                    navigate({
                      ...search,
                      cursor: result.data?.pagination.nextCursor ?? undefined,
                    })
                  }
                >
                  下一批
                </Button>
              ) : null}
            </nav>
          ) : null}
        </div>

        {/* 右侧辅栏卡片：对应 HeroSpace 右侧 Meetings 卡片节奏 */}
        <aside aria-label="题库概览" className="min-w-0 space-y-4 lg:sticky lg:top-6">
          <section className="bg-panel shadow-subtle rounded-card space-y-3 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal aria-hidden="true" className="text-fg-meta size-4" />
                <span className="text-foreground font-heading text-sm">按难度浏览</span>
              </div>
              <span className="text-fg-meta text-xs">本批统计</span>
            </div>

            <div className="space-y-1">
              {(['EASY', 'MEDIUM', 'HARD'] as const).map((level) => {
                const selected = search.difficulty === level;
                const count = difficultyCounts[level];
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={selected}
                    onClick={() =>
                      navigate({
                        ...search,
                        difficulty: selected ? undefined : level,
                        cursor: undefined,
                      })
                    }
                    className={cn(
                      'hover:bg-surface-translucent focus-visible:outline-ring duration-fast rounded-item flex w-full cursor-pointer items-stretch gap-3 px-2.5 py-2.5 text-left transition-colors outline-none focus-visible:outline-1 motion-reduce:transition-none',
                      selected && 'bg-surface-translucent-hover',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn('w-0.5 shrink-0 rounded-full', difficultyBarColor[level])}
                    />
                    <span className="min-w-0 flex-1 space-y-1.5">
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-foreground font-heading text-sm">
                          {difficultyLabel(level)}
                        </span>
                        <span className="text-fg-meta font-mono text-xs tabular-nums">
                          {count} 道
                        </span>
                      </span>
                      <Badge dot variant={difficultyBadgeTone[level]}>
                        {selected ? '当前筛选中' : `筛选${difficultyLabel(level)}题目`}
                      </Badge>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {popularTags.length > 0 ? (
            <section className="bg-panel shadow-subtle rounded-card space-y-3 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Tag aria-hidden="true" className="text-fg-meta size-4" />
                  <span className="text-foreground font-heading text-sm">热门标签</span>
                </div>
                <span className="text-fg-meta text-xs tabular-nums">{popularTags.length} 个</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {popularTags.map(([tag, count]) => (
                  <Pill
                    key={tag}
                    selected={search.tag?.includes(tag) ?? false}
                    onClick={() => toggleTagFilter(tag)}
                  >
                    {tag} · {count}
                  </Pill>
                ))}
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function problemError(error: unknown) {
  return error instanceof ApiError && error.kind === 'contract'
    ? '题库服务返回了无效数据，请稍后重试。'
    : '网络或题库服务异常，已有内容不会被清空。';
}

function isInvalidCursor(error: unknown) {
  return error instanceof ApiError && error.code === 'INVALID_CURSOR';
}
