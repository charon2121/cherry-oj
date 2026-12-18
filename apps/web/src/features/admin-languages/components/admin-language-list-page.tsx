import { Button, cn, Skeleton, Table, tableVariants, typographyVariants } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronRight, FileCode2 } from 'lucide-react';

import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import type { AdminLanguageSetting } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { adminLanguageKeys, listLanguageSettings } from '../api/admin-languages-api';
import { useRedirectWhenSignedOut } from './use-redirect-when-signed-out';

const updatedAtFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function languageRows(items: AdminLanguageSetting[]) {
  return items.map(({ id, displayName, solutionPrefix, updatedAt }) => {
    const prefix = solutionPrefix.trimEnd();
    return {
      id,
      displayName,
      updatedAt,
      searchable: `${displayName} ${id}`.toLowerCase(),
      lines: prefix ? prefix.split('\n').length : 0,
    };
  });
}

const table = tableVariants();
const columns =
  'grid grid-cols-[minmax(0,1fr)_4.25rem_1rem] items-center gap-x-3 px-3 @sm:px-4 @xl:grid-cols-[minmax(0,1.5fr)_minmax(5rem,1fr)_11rem_1rem]';

function focusLanguage(link: HTMLAnchorElement | null) {
  if (!link) return;
  link.focus({ preventScroll: true });
  link.scrollIntoView({ block: 'nearest' });
}

export function AdminLanguageListPage() {
  const languages = useQuery({
    queryKey: adminLanguageKeys.all,
    select: languageRows,
    queryFn: ({ signal }) => listLanguageSettings(signal),
  });
  const href = useLocation({ select: (location) => location.href });
  const anchor = useLocation({ select: (location) => location.hash });
  useRedirectWhenSignedOut(languages.error, href);
  const navigate = useNavigate();
  const search = useSearch({ from: '/admin/languages' });
  const query = search.q ?? '';
  const update = (q: string) => {
    void navigate({
      to: '/admin/languages',
      search: q ? { q } : {},
      replace: true,
      resetScroll: false,
    });
  };
  const items = languages.data ?? [];
  const normalized = query.trim().toLowerCase();
  const matching = items.filter((item) => item.searchable.includes(normalized));

  const state = languages.isPending ? (
    <div role="status">
      <span className="sr-only">正在加载语言…</span>
      <div className="grid gap-1" aria-hidden>
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-14 rounded-xl" />
        ))}
      </div>
    </div>
  ) : languages.isError ? (
    <RequestState
      variant="error"
      size="page"
      title="语言加载失败"
      action={
        <Button variant="outline" onPress={() => void languages.refetch()} size="lg">
          重试
        </Button>
      }
    >
      {apiErrorMessage(languages.error, '请稍后重试。')}
    </RequestState>
  ) : items.length === 0 ? (
    <RequestState variant="empty" size="page" title="暂无语言">
      {null}
    </RequestState>
  ) : undefined;

  return (
    <div className="@container grid grid-cols-[minmax(0,1fr)] gap-5 py-6 sm:py-8">
      <header className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-3">
        <h1 className={typographyVariants({ type: 'h3' }).base()}>语言</h1>
        <span role="status" className="text-muted text-sm tabular-nums empty:hidden">
          {languages.isSuccess &&
            (query.trim()
              ? `匹配 ${matching.length} / ${items.length} 门`
              : `共 ${items.length} 门`)}
        </span>
      </header>
      <section aria-label="语言" className="grid min-w-0 grid-cols-1 gap-4">
        <SearchInput
          aria-label="搜索语言"
          value={query}
          maxLength={100}
          placeholder="搜索语言名称或标识"
          containerClassName="w-full @xl:max-w-96"
          onChange={(event) => update(event.target.value)}
        />
        {state ??
          (matching.length === 0 ? (
            <RequestState
              variant="empty"
              title="没有匹配的语言"
              action={
                <Button variant="ghost" size="sm" onPress={() => update('')}>
                  清除搜索
                </Button>
              }
            >
              {null}
            </RequestState>
          ) : (
            <Table>
              <div
                aria-hidden
                className={table.header({
                  class: cn(columns, 'text-muted py-2.5 text-sm font-medium'),
                })}
              >
                <span>语言名称</span>
                <span>公共前缀</span>
                <span className="hidden @xl:inline">最近更新</span>
              </div>
              <ul
                className={table.body({
                  class: 'bg-surface text-surface-foreground divide-separator divide-y text-sm',
                })}
              >
                {matching.map((language) => {
                  const id = 'language-' + language.id;
                  return (
                    <li key={language.id}>
                      <Link
                        ref={anchor === id ? focusLanguage : undefined}
                        id={id}
                        to="/admin/languages/$languageId"
                        params={{ languageId: language.id }}
                        search={search}
                        aria-label={language.displayName}
                        aria-describedby={`identifier-${language.id} prefix-${language.id} updated-${language.id}`}
                        className={cn(
                          columns,
                          'hover:bg-surface-secondary focus-visible:outline-focus group min-h-14 py-2 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 motion-reduce:transition-none',
                        )}
                      >
                        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                          <span className="font-medium wrap-anywhere underline-offset-4 group-hover:underline group-focus-visible:underline">
                            {language.displayName}
                          </span>
                          <code
                            id={'identifier-' + language.id}
                            className="text-muted font-mono text-xs wrap-anywhere"
                          >
                            {language.id}
                          </code>
                        </div>
                        <span
                          id={'prefix-' + language.id}
                          className="row-span-2 flex items-center gap-1.5 tabular-nums @xl:row-span-1"
                        >
                          <span className="sr-only">公共前缀</span>
                          {language.lines ? (
                            <>
                              <FileCode2
                                className="text-muted hidden size-4 shrink-0 @xl:block"
                                aria-hidden
                              />
                              {language.lines} 行
                            </>
                          ) : (
                            <>
                              <span className="text-muted" aria-hidden title="仅空白">
                                —
                              </span>
                              <span className="sr-only">仅空白</span>
                            </>
                          )}
                        </span>
                        <time
                          id={'updated-' + language.id}
                          className="text-muted col-start-1 row-start-2 text-xs tabular-nums @xl:col-auto @xl:row-auto @xl:text-sm"
                          dateTime={language.updatedAt}
                        >
                          <span className="sr-only">最近更新</span>
                          {updatedAtFormat.format(new Date(language.updatedAt))}
                        </time>
                        <ChevronRight
                          className="text-muted group-hover:text-foreground row-span-2 size-4 @xl:row-span-1"
                          aria-hidden
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Table>
          ))}
      </section>
    </div>
  );
}
