import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Braces } from 'lucide-react';

import { AsyncState } from '@/components/ui/async-state';
import { Button } from '@/components/ui/button';
import { DataList, dataListRowLinkClasses } from '@/components/ui/data-list';
import { Heading } from '@/components/ui/typography';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

import { adminLanguageKeys, listLanguageSettings } from '../api/admin-languages-api';
import { useRedirectWhenSignedOut } from './use-redirect-when-signed-out';

const updatedAtFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });

export function AdminLanguageListPage() {
  const languages = useQuery({
    queryKey: adminLanguageKeys.all,
    queryFn: ({ signal }) => listLanguageSettings(signal),
  });
  useRedirectWhenSignedOut(languages.error, '/admin/languages');

  const items = languages.data ?? [];

  const state = languages.isPending ? (
    <AsyncState variant="loading" size="page" title="正在加载语言…" progressLabel="正在加载语言…">
      {null}
    </AsyncState>
  ) : languages.isError ? (
    <AsyncState
      variant="error"
      size="page"
      title="语言加载失败"
      action={
        <Button variant="secondary" onClick={() => void languages.refetch()}>
          重试
        </Button>
      }
    >
      {apiErrorMessage(languages.error, '请稍后重试。')}
    </AsyncState>
  ) : undefined;

  return (
    <div className="px-gutter-phone sm:px-gutter-tablet lg:px-gutter-desktop mx-auto max-w-[74rem] min-w-0 py-6 sm:py-8">
      <div className="mb-6">
        <Heading level={1} size="2xl">
          语言
        </Heading>
      </div>

      {state ?? (
        <DataList
          caption="语言"
          align="spread"
          rows={items}
          rowKey={(language) => language.id}
          rowInteractive
          renderRow={(language) => ({
            leading: <Braces aria-hidden="true" className="text-fg-meta size-4" />,
            title: (
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <Link
                  to="/admin/languages/$languageId"
                  params={{ languageId: language.id }}
                  className={cn(dataListRowLinkClasses, 'font-heading truncate')}
                >
                  {language.displayName}
                </Link>
                <span className="text-fg-meta font-mono text-xs" title={language.id}>
                  {language.id}
                </span>
              </span>
            ),
            trailing: (
              <time
                dateTime={language.updatedAt}
                className="text-fg-meta font-mono text-xs tabular-nums"
                title="更新日期"
              >
                {updatedAtFormat.format(new Date(language.updatedAt))}
              </time>
            ),
          })}
        />
      )}
    </div>
  );
}
