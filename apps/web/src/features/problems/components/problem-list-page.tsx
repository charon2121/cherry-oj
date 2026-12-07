import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Button } from '@/components/ui/button';
import { DataList, dataListRowLinkClasses } from '@/components/ui/data-list';
import { ListPageTemplate } from '@/components/ui/page-templates';
import { Pill } from '@/components/ui/pill';
import { SearchInput } from '@/components/ui/search-input';
import { SelectField } from '@/components/ui/select';
import { Heading, Text } from '@/components/ui/typography';
import type { ProblemSummary } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { cn } from '@/lib/utils';

import { listProblems, problemKeys, type ProblemSearch } from '../api/problems-api';
import { codeModeLabels } from '../lib/code-mode';
import {
  defaultProblemCatalogSearch,
  problemCatalogRowAnchor,
} from '../lib/problem-catalog-search';
import { DifficultyIcon, difficultyLabel } from './difficulty-icon';
import { ProblemResultKeyboardHint, problemResultKeyboardProps } from './problem-result-keyboard';

type ProblemListPageProps = {
  search: ProblemSearch;
  navigate: (search: ProblemSearch) => void;
};

const difficultyTone: Record<ProblemSummary['difficulty'], string> = {
  EASY: 'bg-success-soft text-success',
  MEDIUM: 'bg-warning-soft text-warning',
  HARD: 'bg-danger-soft text-danger',
  UNRATED: 'bg-surface text-fg-muted',
};
const difficulties = [undefined, 'EASY', 'MEDIUM', 'HARD', 'UNRATED'] as const;
const catalogMetadataColumns =
  'grid w-84 shrink-0 grid-cols-[4.5rem_5rem_minmax(0,1fr)_1rem] items-center gap-x-3';

function useFilterDraft(applied: string) {
  const [draft, setDraft] = useState<{ applied: string; value: string; keepFor?: string }>({
    applied,
    value: applied,
  });
  if (draft.applied !== applied) {
    setDraft({
      applied,
      value: draft.keepFor === applied ? draft.value : applied,
    });
  }
  return {
    value: draft.value,
    setValue: (value: string) => setDraft({ applied, value }),
    keepDraftWhenAppliedChangesTo: (next: string) => {
      if (draft.value !== applied) setDraft({ ...draft, keepFor: next });
    },
  };
}

function parseTags(value: string) {
  return [
    ...new Set(
      value
        .split(/[,，]/u)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ].slice(0, 10);
}

export function ProblemListPage({ search, navigate }: ProblemListPageProps) {
  const appliedTags = search.tag ?? [];
  const appliedTagText = appliedTags.join(', ');
  const keyword = useFilterDraft(search.q ?? '');
  const tagText = useFilterDraft(appliedTagText);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const moreFiltersId = useId();
  const moreFiltersStatusId = useId();
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const returnRow = useRef<HTMLAnchorElement>(null);
  const restoredAnchor = useRef('');
  const rowAnchor = useLocation({ select: (location) => location.hash });

  const result = useQuery({
    queryKey: problemKeys.publicList(search),
    queryFn: ({ signal }) => listProblems(search, signal),
    placeholderData: keepPreviousData,
  });
  const isLoading = result.isPending || result.isPlaceholderData;
  const items = isLoading ? [] : (result.data?.items ?? []);

  // 返回的游标可能需要重新请求，等该批次的目标行实际挂载后再交还焦点。
  useEffect(() => {
    if (!rowAnchor) {
      restoredAnchor.current = '';
      return;
    }
    const row = returnRow.current;
    if (!row || restoredAnchor.current === rowAnchor) return;
    restoredAnchor.current = rowAnchor;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  }, [rowAnchor, result.data, isLoading]);
  const languageOptions = new Map<string, string>();
  const availableTags = new Set<string>();
  for (const problem of result.data?.items ?? []) {
    for (const language of problem.allowedLanguages) {
      languageOptions.set(language.id, language.displayName);
    }
    for (const tag of problem.tags) {
      availableTags.add(tag);
    }
  }
  // 公共接口仅返回本批配置的语言。恢复已应用的条件时始终保留该选项。
  if (search.language && !languageOptions.has(search.language)) {
    languageOptions.set(search.language, search.language);
  }

  const appliedFilters = [
    ...(search.q ? [{ key: 'q', value: search.q, label: '关键词' }] : []),
    ...(search.difficulty
      ? [{ key: 'difficulty', value: difficultyLabel(search.difficulty), label: '难度' }]
      : []),
    ...(search.language
      ? [
          {
            key: 'language',
            value: languageOptions.get(search.language) ?? search.language,
            label: '语言',
          },
        ]
      : []),
    ...(search.codeMode
      ? [{ key: 'codeMode', value: codeModeLabels[search.codeMode], label: '模式' }]
      : []),
    ...[...new Set(appliedTags)].map((tag) => ({ key: 'tag', value: tag, label: '标签' })),
  ];
  const filtered = appliedFilters.length > 0;
  const hasCatalogContext =
    filtered ||
    search.cursor !== undefined ||
    search.sort !== defaultProblemCatalogSearch.sort ||
    search.size !== defaultProblemCatalogSearch.size;
  const draftTags = tagText.value === appliedTagText ? appliedTags : parseTags(tagText.value);
  const hasTagDraft = draftTags.join(', ') !== appliedTagText;
  const hasTextDraft = keyword.value.trim() !== (search.q ?? '') || hasTagDraft;
  const moreFilterCount =
    appliedTags.length + Number(Boolean(search.language)) + Number(Boolean(search.codeMode));
  const moreFiltersStatus = [
    moreFilterCount ? `已应用 ${moreFilterCount} 项` : '',
    hasTagDraft ? '有待应用的标签' : '',
  ]
    .filter(Boolean)
    .join('，');
  const suggestedTags = [...availableTags].slice(0, 8);

  const changeFilters = (patch: Partial<ProblemSearch>) =>
    navigate({ ...search, ...patch, cursor: undefined });

  const clearFilters = () => {
    keyword.setValue('');
    tagText.setValue('');
    changeFilters({
      q: undefined,
      difficulty: undefined,
      codeMode: undefined,
      language: undefined,
      tag: undefined,
    });
    resultsHeading.current?.focus();
  };

  const applyTags = (tags: string[]) => {
    tagText.keepDraftWhenAppliedChangesTo(tags.join(', '));
    changeFilters({ tag: tags.length ? tags : undefined });
  };

  const removeFilter = ({ key, value }: { key: string; value: string }) => {
    if (key === 'tag') {
      applyTags(appliedTags.filter((tag) => tag !== value));
    } else {
      if (key === 'q') keyword.keepDraftWhenAppliedChangesTo('');
      changeFilters({ [key]: undefined });
    }
    resultsHeading.current?.focus();
  };

  const changeBatch = (cursor: string | undefined) => {
    navigate({ ...search, cursor });
    resultsHeading.current?.focus();
  };

  const renderRow = (problem: ProblemSummary) => {
    const anchor = problemCatalogRowAnchor(problem.slug);
    const visibleTags = problem.tags.slice(0, 3).join(' · ');
    const extraTags = problem.tags.length - 3;
    const languages = problem.allowedLanguages.map((language) => language.displayName).join(' / ');
    const mode = codeModeLabels[problem.codeMode];
    const difficulty = (
      <span
        className={cn(
          'rounded-badge inline-flex w-fit shrink-0 items-center gap-1.5 px-2 py-1 text-xs leading-none',
          difficultyTone[problem.difficulty],
        )}
      >
        <span aria-hidden="true" className="inline-flex">
          <DifficultyIcon difficulty={problem.difficulty} />
        </span>
        {difficultyLabel(problem.difficulty)}
      </span>
    );
    return {
      title: (
        <span className="block min-w-0 whitespace-normal">
          <span className="flex min-w-0 items-start justify-between gap-3">
            <Link
              {...problemResultKeyboardProps}
              id={anchor}
              ref={rowAnchor === anchor ? returnRow : undefined}
              to="/problems/$slug"
              params={{ slug: problem.slug }}
              search={hasCatalogContext ? { catalog: search } : {}}
              className={cn(
                dataListRowLinkClasses,
                'font-heading scroll-mt-header min-w-0 text-base leading-snug wrap-anywhere',
              )}
            >
              {problem.title}
            </Link>
            <ChevronRight
              className="text-fg-meta mt-0.5 size-4 shrink-0 md:hidden"
              aria-hidden="true"
            />
          </span>
          {visibleTags ? (
            <span
              className="text-fg-meta mt-1.5 flex min-w-0 items-center gap-2 text-xs"
              title={problem.tags.join(' · ')}
            >
              <span className="min-w-0 truncate">{visibleTags}</span>
              {extraTags > 0 ? (
                <span className="shrink-0 tabular-nums" aria-label={`还有 ${extraTags} 个标签`}>
                  +{extraTags}
                </span>
              ) : null}
            </span>
          ) : null}
          <span className="text-fg-meta mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs md:hidden">
            {difficulty}
            <span>{mode}</span>
            {languages ? <span className="font-mono wrap-anywhere">{languages}</span> : null}
          </span>
        </span>
      ),
      trailing: (
        <div className={catalogMetadataColumns}>
          {difficulty}
          <span className="text-fg-2 whitespace-nowrap">{mode}</span>
          <span className="text-fg-meta truncate font-mono text-xs" title={languages}>
            {languages || '—'}
          </span>
          <ChevronRight className="text-fg-meta size-4 shrink-0" aria-hidden="true" />
        </div>
      ),
    };
  };

  const pageState = isLoading ? (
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
          <Button variant="secondary" onClick={() => changeBatch(undefined)}>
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
    >
      {filtered ? '移除一个条件即可扩大搜索范围。' : null}
    </AsyncState>
  ) : undefined;

  const nextCursor = result.data?.pagination.nextCursor;
  const showNextBatch = Boolean(result.data?.pagination.hasMore && nextCursor);

  return (
    <ListPageTemplate
      title="题库"
      titleVisible
      width="column"
      className="[&_h1]:font-heading [&_h1]:tracking-display sm:py-10 [&_h1]:text-3xl sm:[&_h1]:text-4xl"
      toolbar={
        <>
          <form
            role="search"
            aria-label="搜索公开题目"
            className="mb-6 min-w-0 space-y-3 sm:mb-8"
            onSubmit={(event) => {
              event.preventDefault();
              changeFilters({
                q: keyword.value.trim() || undefined,
                tag: draftTags.length ? draftTags : undefined,
              });
            }}
          >
            <div className="border-border bg-panel rounded-card flex min-w-0 items-center gap-1.5 border p-1.5 sm:gap-2 sm:p-2">
              <SearchInput
                aria-label="关键词"
                value={keyword.value}
                maxLength={100}
                placeholder="搜索题目标题或标识…"
                containerClassName="min-h-9 flex-1 bg-transparent px-2.5 hover:bg-transparent sm:min-h-10 sm:px-3.5"
                className="sm:text-base"
                onChange={(event) => keyword.setValue(event.target.value)}
              />
              <Button
                type="submit"
                className="shrink-0 px-3.5 sm:px-5"
                variant={hasTextDraft ? 'primary' : 'subtle'}
              >
                搜索
              </Button>
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div
                role="group"
                aria-label="难度筛选"
                className="flex min-w-0 flex-wrap items-center gap-1.5"
              >
                {difficulties.map((difficulty) => (
                  <Pill
                    key={difficulty ?? 'all'}
                    selected={search.difficulty === difficulty}
                    className="px-2.5 focus-visible:outline-offset-[-1px] sm:px-3.5"
                    onClick={() => {
                      if (search.difficulty !== difficulty) changeFilters({ difficulty });
                    }}
                  >
                    {difficulty ? difficultyLabel(difficulty) : '全部'}
                  </Pill>
                ))}
              </div>
              <Button
                type="button"
                size="sm"
                variant="toolbar"
                className="max-w-full shrink-0"
                aria-label="更多筛选"
                aria-expanded={moreFiltersOpen}
                aria-controls={moreFiltersId}
                aria-describedby={moreFiltersStatus ? moreFiltersStatusId : undefined}
                onClick={() => setMoreFiltersOpen((open) => !open)}
              >
                <SlidersHorizontal aria-hidden="true" />
                更多筛选
                {moreFilterCount ? (
                  <span
                    className="bg-surface-hover rounded-circle min-w-5 px-1 text-xs tabular-nums"
                    aria-hidden="true"
                  >
                    {moreFilterCount}
                  </span>
                ) : null}
                <ChevronDown className={cn(moreFiltersOpen && 'rotate-180')} aria-hidden="true" />
              </Button>
            </div>
            <span id={moreFiltersStatusId} className="sr-only">
              {moreFiltersStatus}
            </span>
            {!moreFiltersOpen && hasTagDraft ? (
              <Text size="xs" tone="meta">
                有待应用的标签，搜索时一并生效。
              </Text>
            ) : null}
            <div id={moreFiltersId} hidden={!moreFiltersOpen}>
              <div className="border-border-soft bg-panel rounded-card space-y-4 border p-3 sm:p-4">
                <div className="grid min-w-0 grid-cols-2 items-start gap-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)] md:gap-3">
                  <SelectField
                    label="语言"
                    value={search.language ?? ''}
                    onValueChange={(value) => changeFilters({ language: value || undefined })}
                    items={[
                      { value: '', label: '全部语言' },
                      ...[...languageOptions].map(([value, label]) => ({ value, label })),
                    ]}
                    description="候选来自本批题目。"
                  />
                  <SelectField
                    label="模式"
                    value={search.codeMode ?? ''}
                    onValueChange={(value) =>
                      changeFilters({ codeMode: (value || undefined) as ProblemSearch['codeMode'] })
                    }
                    items={[
                      { value: '', label: '全部模式' },
                      { value: 'ACM', label: codeModeLabels.ACM },
                      { value: 'CORE', label: codeModeLabels.CORE },
                    ]}
                  />
                  <div className="col-span-2 min-w-0 md:col-span-1">
                    <label
                      htmlFor={`${moreFiltersId}-tags`}
                      className="font-heading mb-1.5 block text-sm"
                    >
                      标签
                    </label>
                    <div className="flex min-w-0 gap-2">
                      <SearchInput
                        id={`${moreFiltersId}-tags`}
                        value={tagText.value}
                        maxLength={200}
                        placeholder="用逗号分隔多个标签"
                        containerClassName="flex-1 px-2.5"
                        onChange={(event) => tagText.setValue(event.target.value)}
                      />
                      <Button
                        type="submit"
                        variant="secondary"
                        className="shrink-0"
                        disabled={!hasTextDraft}
                      >
                        应用
                      </Button>
                    </div>
                  </div>
                </div>
                {suggestedTags.length > 0 ? (
                  <div
                    role="group"
                    aria-label="本批标签"
                    className="border-border-soft flex min-w-0 flex-wrap items-center gap-1.5 border-t pt-3"
                  >
                    <Text as="span" size="xs" tone="meta" className="mr-1 shrink-0">
                      本批标签
                    </Text>
                    {suggestedTags.map((tag) => {
                      const selected = appliedTags.includes(tag);
                      return (
                        <Pill
                          key={tag}
                          selected={selected}
                          className="disabled:text-fg-disabled min-h-7 px-2.5 focus-visible:outline-offset-[-1px] disabled:cursor-not-allowed"
                          disabled={!selected && appliedTags.length >= 10}
                          onClick={() =>
                            applyTags(
                              selected
                                ? appliedTags.filter((item) => item !== tag)
                                : [...appliedTags, tag],
                            )
                          }
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {selected ? (
                              <Check className="size-3 shrink-0" aria-hidden="true" />
                            ) : null}
                            <span className="min-w-0 wrap-anywhere">{tag}</span>
                          </span>
                        </Pill>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>
          </form>

          <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <Heading
                ref={resultsHeading}
                tabIndex={-1}
                level={2}
                size="lg"
                className="focus-visible:outline-ring rounded-item focus-visible:outline-1"
              >
                {filtered ? '搜索结果' : '公开题目'}
              </Heading>
              <Text role="status" size="xs" tone="meta" className="tabular-nums">
                {!isLoading && result.data ? `本批 ${items.length} 道题` : null}
              </Text>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-3">
              {items.length > 1 ? <ProblemResultKeyboardHint className="sm:mr-1" /> : null}
              <SelectField
                labelPlacement="hidden"
                label="排序"
                value={search.sort}
                onValueChange={(value) => changeFilters({ sort: value as ProblemSearch['sort'] })}
                items={[
                  { value: 'UPDATED_DESC', label: '最近更新' },
                  { value: 'UPDATED_ASC', label: '最早更新' },
                  { value: 'TITLE_ASC', label: '标题' },
                ]}
              />
            </div>
          </div>
          {filtered ? (
            <div
              role="group"
              aria-label="已应用筛选"
              className="mb-3 flex min-w-0 flex-wrap items-center gap-2"
            >
              {appliedFilters.map(({ key, label, value }) => (
                <Button
                  key={`${key}-${value}`}
                  variant="subtle"
                  size="sm"
                  aria-label={`移除${label}筛选 ${value}`}
                  className="h-auto min-h-8 min-w-0"
                  onClick={() => removeFilter({ key, value })}
                >
                  <span className="text-fg-meta shrink-0">{label}</span>
                  <span className="text-foreground min-w-0 wrap-anywhere">{value}</span>
                  <X className="size-3.5" aria-hidden="true" />
                </Button>
              ))}
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                清除筛选
              </Button>
            </div>
          ) : null}
        </>
      }
      state={pageState}
      pagination={
        result.data && (search.cursor || showNextBatch) ? (
          <nav aria-label="题库分页" className="flex flex-wrap items-center justify-end gap-2">
            {search.cursor ? (
              <Button variant="secondary" onClick={() => changeBatch(undefined)}>
                返回首批
              </Button>
            ) : null}
            {showNextBatch && nextCursor ? (
              <Button
                variant="secondary"
                disabled={result.isFetching}
                onClick={() => changeBatch(nextCursor)}
              >
                下一批
                <ArrowRight aria-hidden="true" />
              </Button>
            ) : null}
          </nav>
        ) : undefined
      }
    >
      {result.isError && result.data ? (
        <div
          role="alert"
          className="border-border bg-panel rounded-card mb-3 flex flex-wrap items-center gap-3 border p-3"
        >
          <Text size="sm" className="text-danger">
            刷新失败，已保留本批结果。
          </Text>
          <Button size="sm" variant="secondary" onClick={() => void result.refetch()}>
            重试
          </Button>
        </div>
      ) : null}
      <DataList
        caption="题目列表"
        className="[&_ul]:divide-border-soft [&_[data-slot=data-list-row]:has(:focus-visible)]:bg-surface-subtle [&_[data-slot=data-list-row]]:min-h-16 [&_[data-slot=data-list-row]]:rounded-none [&_ul]:space-y-0 [&_ul]:divide-y"
        header={
          <div
            className="text-fg-meta border-border-soft hidden items-center justify-between gap-4 border-b py-2 text-xs md:flex"
            aria-hidden="true"
          >
            <span className="min-w-0">题目</span>
            <div className={catalogMetadataColumns}>
              <span>难度</span>
              <span>代码模式</span>
              <span>配置语言</span>
            </div>
          </div>
        }
        rows={items}
        rowKey={(problem) => problem.problemId}
        renderRow={renderRow}
        rowInteractive
        aria-busy={result.isFetching || undefined}
      />
    </ListPageTemplate>
  );
}

function problemError(error: unknown) {
  return error instanceof ApiError && error.kind === 'contract'
    ? '题库服务返回了无效数据，请稍后重试。'
    : '题库暂时不可用，请检查网络连接后重试。';
}

function isInvalidCursor(error: unknown) {
  return error instanceof ApiError && error.code === 'INVALID_CURSOR';
}
