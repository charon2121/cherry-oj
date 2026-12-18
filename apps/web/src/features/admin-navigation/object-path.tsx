import { cn } from '@heroui/react';
import { Link, useLocation, useMatch } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';

import { adminProblemListLink } from '@/features/problems/lib/admin-problem-search';

import { adminBreadcrumbsFor } from './admin-navigation-model';

export function ObjectPath({
  children,
  titleInView = false,
}: {
  children: ReactNode;
  titleInView?: boolean;
}) {
  const path = useLocation({ select: (location) => location.pathname });
  const problem = useMatch({ from: '/admin/problems/$problemId', shouldThrow: false });
  const language = useMatch({ from: '/admin/languages/$languageId', shouldThrow: false });
  const section = adminBreadcrumbsFor(path).at(-1)?.label;
  const title = '返回' + section + '列表';
  const back = {
    className:
      'text-muted hover:text-foreground inline-flex min-h-8 min-w-8 shrink-0 items-center gap-1 text-sm',
    title,
    children: (
      <>
        <ArrowLeft aria-hidden className="size-4" />
        <span
          className={cn('hidden', titleInView ? '@[5rem]/path:inline' : '@[10rem]/path:inline')}
        >
          {section}
          {titleInView && '列表'}
        </span>
      </>
    ),
  };
  return (
    <nav
      aria-label="面包屑"
      className="@container/path flex min-w-0 flex-1 items-center gap-2 text-sm @lg:gap-3"
    >
      {problem && <Link {...adminProblemListLink(problem)} {...back} aria-label={section} />}
      {language && (
        <Link
          to="/admin/languages"
          search={language.search}
          hash={'language-' + language.params.languageId}
          {...back}
          aria-label={title}
        />
      )}
      {children}
    </nav>
  );
}
