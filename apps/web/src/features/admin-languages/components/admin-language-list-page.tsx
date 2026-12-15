import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Braces, ChevronRight } from 'lucide-react';
import { useState } from 'react';

import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import { Button } from '@/components/ui/button';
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
    <RequestState variant="loading" size="page" title="正在加载语言…" progressLabel="正在加载语言…">
      {null}
    </RequestState>
  ) : languages.isError ? (
    <RequestState
      variant="error"
      size="page"
      title="语言加载失败"
      action={
        <Button variant="outline" onClick={() => void languages.refetch()} size="lg">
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
    <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">语言</h1>
          <div className="text-muted-foreground mt-1 text-sm">
            管理各语言的公共前缀代码。题目支持的语言和起始代码在题目内设置。
          </div>
        </div>
      </header>
      <div className="min-w-0">
        <section aria-label="语言" className="min-w-0">
          <div className="list-toolbar">
            <h2>核心代码题 · 公共前缀</h2>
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
                className="text-muted-foreground [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6"
                role="status"
              >
                没有匹配的语言
                <Button
                  variant="link"
                  className="h-auto gap-1 p-0 text-xs"
                  type="button"
                  onClick={() => setQuery('')}
                >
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
                    >
                      <Braces aria-hidden="true" />
                      <span>
                        <strong>{language.displayName}</strong>
                        <code>{language.id}</code>
                      </span>
                      <span>前缀 {language.solutionPrefix.trimEnd().split('\n').length} 行</span>
                      <time dateTime={language.updatedAt}>
                        更新于 {updatedAtFormat.format(new Date(language.updatedAt))}
                      </time>
                      <span>
                        编辑前缀 <ChevronRight aria-hidden="true" />
                      </span>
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
