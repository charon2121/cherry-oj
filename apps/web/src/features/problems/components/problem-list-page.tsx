import { Button, Label, Surface, Typography, typographyVariants } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';

import { FormField } from '@/components/form-field';
import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import { SelectField } from '@/components/select-field';
import { languageDirectoryQuery, languageLabels } from '@/features/languages/language-directory';
import { ApiError } from '@/lib/api/api-client';
import { problemKeywordError } from '@/lib/problem-keyword';

import { listProblems, problemKeys, type ProblemSearch } from '../api/problems-api';
import { codeModeLabels } from '../lib/code-mode';
import { defaultProblemCatalogSearch } from '../lib/problem-catalog-search';
import { formatTagFilter, parseTagFilter, validProblemTag } from '../lib/problem-tags';
import { CatalogRows } from './catalog-rows';
import { difficultyLabel } from './difficulty-icon';

type ProblemListPageProps = {
  search: ProblemSearch;
  navigate: (search: ProblemSearch) => void;
};

const difficulties = [undefined, 'EASY', 'MEDIUM', 'HARD', 'UNRATED'] as const;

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

export function ProblemListPage({ search, navigate }: ProblemListPageProps) {
  const appliedTags = search.tag ?? [];
  const appliedTagText = formatTagFilter(appliedTags);
  const keyword = useFilterDraft(search.q ?? '');
  const keywordError = problemKeywordError(keyword.value);
  const tagText = useFilterDraft(appliedTagText);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const moreFiltersId = useId();
  const moreFiltersStatusId = useId();
  const resultsHeading = useRef<HTMLHeadingElement>(null);

  const result = useQuery({
    queryKey: problemKeys.publicList(search),
    queryFn: ({ signal }) => listProblems(search, signal),
    placeholderData: keepPreviousData,
  });
  const batch =
    result.isError &&
    (!result.data?.items.length || isInvalidCursor(result.error) || accessDenied(result.error))
      ? undefined
      : result.data;
  const items = batch?.items ?? [];
  const updating = result.isPlaceholderData;
  const isLoading = result.isPending || (updating && items.length === 0);

  const languageOptions = new Map<string, string>();
  const availableTags = new Set<string>();
  for (const problem of items) {
    for (const language of problem.allowedLanguages) {
      languageOptions.set(language.id, language.displayName);
    }
    for (const tag of problem.tags) {
      availableTags.add(tag);
    }
  }
  // 题库选项仍来自本批题目。筛选结果为空时从目录恢复已选名称，包括历史链接。
  const directory = useQuery({
    ...languageDirectoryQuery(),
    enabled: !!search.language && !result.isPending && !languageOptions.has(search.language),
  });
  if (search.language && !languageOptions.has(search.language)) {
    languageOptions.set(
      search.language,
      languageLabels(directory.data).get(search.language) ?? search.language,
    );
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
  const draftTags = tagText.value === appliedTagText ? appliedTags : parseTagFilter(tagText.value);
  const tagError =
    draftTags.length > 10
      ? '最多筛选 10 个标签。'
      : draftTags.every(validProblemTag)
        ? undefined
        : '每个标签不能超过 32 个字符。';
  const hasTagDraft = formatTagFilter(draftTags) !== appliedTagText;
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
    tagText.keepDraftWhenAppliedChangesTo(formatTagFilter(tags));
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

  const pageState = isLoading ? (
    <RequestState variant="loading" size="page" title="正在加载题库…" progressLabel="正在加载题库…">
      {null}
    </RequestState>
  ) : result.isError && !batch ? (
    <RequestState
      variant="error"
      size="page"
      live="assertive"
      title={isInvalidCursor(result.error) ? '题库游标已失效' : '题库暂时无法加载'}
      action={
        isInvalidCursor(result.error) ? (
          <Button variant="outline" onPress={() => changeBatch(undefined)} size="md">
            返回首批
          </Button>
        ) : (
          <Button variant="outline" onPress={() => void result.refetch()} size="md">
            <RotateCcw aria-hidden="true" />
            重试
          </Button>
        )
      }
    >
      {isInvalidCursor(result.error)
        ? '列表已发生变化，请从首批继续浏览。'
        : problemError(result.error)}
    </RequestState>
  ) : items.length === 0 ? (
    <RequestState
      variant="empty"
      size="page"
      title={filtered ? '没有符合筛选的题目' : '题库还没有公开题目'}
    />
  ) : undefined;

  const nextCursor = batch?.pagination.nextCursor;
  const showNextBatch = Boolean(batch?.pagination.hasMore && nextCursor);

  return (
    <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-3 px-3 py-4 sm:gap-4 sm:px-6 sm:py-6">
      <form
        role="search"
        aria-label="搜索公开题目"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 sm:gap-x-3 xl:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          if (keywordError) return;
          if (tagError) {
            setMoreFiltersOpen(true);
            return;
          }
          changeFilters({
            q: keyword.value.trim() || undefined,
            tag: draftTags.length ? draftTags : undefined,
          });
        }}
      >
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 lg:col-span-2 xl:col-span-1 xl:pr-6">
          <h1 className={typographyVariants({ type: 'h3' }).base()}>题库</h1>
          <h2
            ref={resultsHeading}
            tabIndex={-1}
            aria-label={filtered ? '搜索结果' : '公开题目'}
            className="focus-visible:outline-focus scroll-mt-16 rounded-md focus-visible:outline-2"
          >
            <span role="status" className="text-muted text-sm tabular-nums">
              {updating && !isLoading
                ? '正在更新…'
                : items.length > 0 && !isLoading
                  ? `本批 ${items.length} 题`
                  : null}
            </span>
          </h2>
        </div>
        <div className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-full lg:col-span-1">
          <FormField compact label="关键词" error={keywordError} className="flex-1">
            <SearchInput
              value={keyword.value}
              placeholder="搜索题目或标识"
              onChange={(event) => keyword.setValue(event.target.value)}
            />
          </FormField>
          <Button
            type="submit"
            isDisabled={!!keywordError}
            className="shrink-0"
            variant={hasTextDraft ? 'primary' : 'secondary'}
            size="md"
          >
            搜索
          </Button>
        </div>
        <div
          role="group"
          aria-label="难度筛选"
          className="col-span-full flex min-w-0 flex-wrap items-center justify-between gap-0.5 sm:col-span-2 sm:justify-start sm:gap-1 lg:col-span-1"
        >
          {difficulties.map((difficulty) => (
            <Button
              key={difficulty ?? 'all'}
              onPress={() => {
                if (search.difficulty !== difficulty) changeFilters({ difficulty });
              }}
              aria-pressed={search.difficulty === difficulty}
              variant={search.difficulty === difficulty ? 'secondary' : 'ghost'}
              size="sm"
              className="aria-pressed:font-semibold forced-colors:aria-pressed:outline"
            >
              {difficulty ? difficultyLabel(difficulty) : '全部'}
            </Button>
          ))}
        </div>
        <Button
          type="button"
          variant={moreFiltersOpen ? 'tertiary' : 'outline'}
          className="max-w-full justify-self-end max-sm:col-start-3 max-sm:row-start-2"
          aria-label="更多筛选"
          aria-expanded={moreFiltersOpen}
          aria-controls={moreFiltersId}
          {...(moreFiltersStatus ? { 'aria-describedby': moreFiltersStatusId } : {})}
          onPress={() => setMoreFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal aria-hidden="true" />
          <span className="hidden sm:inline">更多筛选</span>
          {moreFilterCount ? (
            <span
              className="bg-default min-w-5 rounded-full px-1 text-xs tabular-nums"
              aria-hidden="true"
            >
              {moreFilterCount}
            </span>
          ) : null}
        </Button>
        <div className="col-span-2 col-start-2 row-start-1 justify-self-end lg:col-span-1 lg:col-start-3 xl:col-start-5">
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
        <span id={moreFiltersStatusId} className="sr-only">
          {moreFiltersStatus}
        </span>
        {!moreFiltersOpen && hasTagDraft ? (
          <Typography type="body-xs" color="muted" className="col-span-full min-w-0">
            有待应用的标签，搜索时一并生效。
          </Typography>
        ) : null}
        <div className="col-span-full" id={moreFiltersId} hidden={!moreFiltersOpen}>
          <div className="border-separator mt-1 space-y-3 border-t pt-3">
            <div className="grid min-w-0 grid-cols-2 items-start gap-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)] md:gap-3">
              <SelectField
                label="本批可选语言"
                searchLabel="搜索语言"
                searchKeys
                value={search.language ?? ''}
                onValueChange={(value) => changeFilters({ language: value || undefined })}
                items={[
                  { value: '', label: '全部语言' },
                  ...[...languageOptions].map(([value, label]) => ({ value, label })),
                ]}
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
                <Label htmlFor={`${moreFiltersId}-tags`} className="mb-1.5">
                  标签
                </Label>
                <div className="flex min-w-0 gap-2">
                  <SearchInput
                    id={`${moreFiltersId}-tags`}
                    value={tagText.value}
                    aria-invalid={!!tagError}
                    aria-describedby={tagError ? `${moreFiltersId}-tag-error` : undefined}
                    placeholder="多个标签用逗号分隔，名称中的逗号写作 \,"
                    containerClassName="flex-1"
                    onChange={(event) => tagText.setValue(event.target.value)}
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    className="shrink-0"
                    isDisabled={!hasTextDraft}
                    size="md"
                  >
                    应用
                  </Button>
                </div>
                {tagError && (
                  <p
                    id={`${moreFiltersId}-tag-error`}
                    role="status"
                    className="text-danger-soft-foreground mt-1 text-sm"
                  >
                    {tagError}
                  </p>
                )}
              </div>
            </div>
            {suggestedTags.length > 0 ? (
              <div
                role="group"
                aria-label="本批标签"
                className="flex min-w-0 flex-wrap items-center gap-1.5"
              >
                <span className="text-muted mr-1 min-w-0 shrink-0 text-xs">本批标签</span>
                {suggestedTags.map((tag) => {
                  const selected = appliedTags.includes(tag);
                  return (
                    <Button
                      key={tag}
                      isDisabled={!selected && appliedTags.length >= 10}
                      onPress={() =>
                        applyTags(
                          selected
                            ? appliedTags.filter((item) => item !== tag)
                            : [...appliedTags, tag],
                        )
                      }
                      aria-pressed={selected}
                      variant={selected ? 'secondary' : 'ghost'}
                      size="sm"
                      className="max-w-full aria-pressed:font-semibold forced-colors:aria-pressed:outline"
                    >
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        {selected ? <Check className="size-3 shrink-0" aria-hidden="true" /> : null}
                        <span className="min-w-0 truncate" title={tag}>
                          {tag}
                        </span>
                      </span>
                    </Button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      </form>
      {filtered ? (
        <div
          role="group"
          aria-label="已应用筛选"
          className="flex min-w-0 flex-wrap items-center gap-2"
        >
          {appliedFilters.map(({ key, label, value }) => (
            <Button
              key={`${key}-${value}`}
              variant="secondary"
              aria-label={`移除${label}筛选 ${value}`}
              size="sm"
              className="max-w-full min-w-0"
              onPress={() => removeFilter({ key, value })}
            >
              <span className="text-muted shrink-0">{label}</span>
              <span className="text-foreground min-w-0 truncate" title={value}>
                {value}
              </span>
              <X aria-hidden="true" />
            </Button>
          ))}
          <Button variant="ghost" size="sm" onPress={clearFilters}>
            清除筛选
          </Button>
        </div>
      ) : null}
      <Surface className="shadow-surface min-w-0 overflow-clip rounded-2xl">
        {pageState ?? (
          <>
            {result.isError && batch ? (
              <div
                role="alert"
                className="border-separator flex flex-wrap items-center gap-3 border-b p-3"
              >
                <Typography type="body-sm" className="text-danger-soft-foreground min-w-0">
                  刷新失败，已保留本批结果。
                </Typography>
                <Button variant="outline" onPress={() => void result.refetch()}>
                  重试
                </Button>
              </div>
            ) : null}
            <CatalogRows
              items={items}
              search={search}
              hasCatalogContext={hasCatalogContext}
              busy={result.isFetching}
              updating={updating}
            />
          </>
        )}
        {batch && (search.cursor || showNextBatch) ? (
          <nav
            aria-label="题库分页"
            className="border-separator flex flex-wrap items-center justify-end gap-2 border-t px-3 py-3 sm:px-5"
          >
            {search.cursor ? (
              <Button
                variant="outline"
                isDisabled={updating}
                onPress={() => changeBatch(undefined)}
                size="md"
              >
                返回首批
              </Button>
            ) : null}
            {showNextBatch && nextCursor ? (
              <Button
                variant="outline"
                isDisabled={updating || result.isFetching}
                onPress={() => changeBatch(nextCursor)}
                size="md"
              >
                下一批
                <ArrowRight aria-hidden="true" />
              </Button>
            ) : null}
          </nav>
        ) : undefined}
      </Surface>
    </div>
  );
}

function accessDenied(error: unknown) {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

function problemError(error: unknown) {
  if (accessDenied(error)) return '题库访问受限，请检查登录状态与账号权限。';
  return error instanceof ApiError && error.kind === 'contract'
    ? '题库服务返回了无效数据，请稍后重试。'
    : '题库暂时不可用，请检查网络连接后重试。';
}

function isInvalidCursor(error: unknown) {
  return error instanceof ApiError && error.code === 'INVALID_CURSOR';
}
