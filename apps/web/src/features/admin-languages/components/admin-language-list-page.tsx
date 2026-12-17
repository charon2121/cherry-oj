import { Button, Card, Chip, Skeleton, Typography } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Braces, ChevronRight } from 'lucide-react';
import { useState } from 'react';

import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { adminLanguageKeys, listLanguageSettings } from '../api/admin-languages-api';
import { useRedirectWhenSignedOut } from './use-redirect-when-signed-out';

const updatedAtFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function AdminLanguageListPage() {
  const languages = useQuery({
    queryKey: adminLanguageKeys.all,
    queryFn: ({ signal }) => listLanguageSettings(signal),
  });
  useRedirectWhenSignedOut(languages.error, '/admin/languages');

  const [query, setQuery] = useState('');
  const items = languages.data ?? [];
  const matching = items.filter((item) =>
    `${item.displayName} ${item.id}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const state = languages.isPending ? (
    <div role="status">
      <span className="sr-only">正在加载语言…</span>
      <div className="language-list" aria-hidden>
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-36 rounded-xl" />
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
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 py-6 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Typography
            type="h3"
            className="wrap-anywhere"
            render={({ children, ...props }) => <h1 {...props}>{children}</h1>}
          >
            语言
          </Typography>
        </div>
      </header>
      <div className="min-w-0">
        <section aria-label="语言" className="min-w-0">
          <div className="list-toolbar">
            <Typography
              type="h6"
              render={({ children, ...props }) => <h2 {...props}>{children}</h2>}
            >
              核心代码题 · 公共前缀
            </Typography>
            <SearchInput
              aria-label="搜索语言"
              value={query}
              placeholder="语言名称或标识"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {state ??
            (matching.length === 0 ? (
              <div
                className="text-muted [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6"
                role="status"
              >
                没有匹配的语言
                <Button variant="ghost" size="sm" type="button" onPress={() => setQuery('')}>
                  清除搜索
                </Button>
              </div>
            ) : (
              <ul className="language-list">
                {matching.map((language) => (
                  <li key={language.id}>
                    <Link
                      to="/admin/languages/$languageId"
                      params={{ languageId: language.id }}
                      aria-label={language.displayName}
                      className="group block h-full rounded-xl no-underline"
                    >
                      <Card className="group-hover:bg-surface-secondary h-full p-5 transition-colors motion-reduce:transition-none">
                        <Card.Header className="flex-row items-center gap-3">
                          <Braces
                            aria-hidden
                            className="text-accent-soft-foreground bg-accent-soft size-10 shrink-0 rounded-lg p-2.5"
                          />
                          <div className="min-w-0 flex-1">
                            <Card.Title className="wrap-anywhere">
                              {language.displayName}
                            </Card.Title>
                            <Card.Description className="font-mono wrap-anywhere">
                              {language.id}
                            </Card.Description>
                          </div>
                          <ChevronRight className="text-muted size-4 shrink-0" aria-hidden />
                        </Card.Header>
                        <Card.Footer className="flex-wrap justify-between gap-2">
                          <Chip variant="soft">
                            前缀 {language.solutionPrefix.trimEnd().split('\n').length} 行
                          </Chip>
                          <time className="text-muted text-xs" dateTime={language.updatedAt}>
                            更新于 {updatedAtFormat.format(new Date(language.updatedAt))}
                          </time>
                        </Card.Footer>
                      </Card>
                    </Link>
                  </li>
                ))}
              </ul>
            ))}
        </section>
      </div>
    </div>
  );
}
