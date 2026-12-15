import { Link, useLocation, useMatch } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';

import { adminProblemListLink } from '@/features/problems/lib/admin-problem-search';

import { adminBreadcrumbsFor } from './admin-navigation-model';

export function ObjectPath({ name }: { name: string }) {
  const path = useLocation({ select: (location) => location.pathname });
  const problem = useMatch({ from: '/admin/problems/$problemId', shouldThrow: false });
  return (
    <nav aria-label="面包屑" className="text-muted-foreground min-w-0 text-sm">
      <ol className="flex min-w-0 items-center gap-1.5">
        <li className="hidden shrink-0 sm:block">
          <Link to="/admin">管理中心</Link>
        </li>
        {adminBreadcrumbsFor(path, name).map(({ to, label }, idx) => (
          <li key={idx} className="flex items-center gap-1.5 not-last:shrink-0 last:min-w-0">
            <ChevronRight
              aria-hidden
              className={idx ? 'size-3.5 shrink-0' : 'size-3.5 shrink-0 max-sm:hidden'}
            />
            {to === '/admin/problems' ? (
              <Link {...adminProblemListLink(problem)}>{label}</Link>
            ) : to === '/admin/languages' ? (
              <Link to={to}>{label}</Link>
            ) : (
              <span className="text-foreground truncate font-semibold" aria-current="page">
                {label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
