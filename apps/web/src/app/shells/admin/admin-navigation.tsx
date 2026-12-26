import { Link, useLocation, useMatch } from '@tanstack/react-router';

import {
  adminNavigationEntries,
  isAdminNavigationGroup,
  isAdminNavigationLeafActive,
} from '@/features/admin-navigation/admin-navigation-model';
import { adminProblemListLink } from '@/features/problems/lib/admin-problem-search';

const destinations = adminNavigationEntries.flatMap((entry) =>
  isAdminNavigationGroup(entry) ? entry.children : [entry],
);
const sections = [
  {
    label: '工作台',
    items: destinations.filter(
      ({ id }) => id === 'dashboard' || id === 'problems' || id === 'agent',
    ),
  },
  {
    label: '平台配置',
    items: destinations.filter(
      ({ id }) => id !== 'dashboard' && id !== 'problems' && id !== 'agent',
    ),
  },
];

export function AdminNavigation({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const problem = useMatch({ from: '/admin/problems/$problemId', shouldThrow: false });
  return sections.map(({ label, items }) => (
    <div key={label} className="grid gap-1" role="group" aria-label={label}>
      <span className="console-label" aria-hidden="true">
        {label}
      </span>
      {items.map((item) => {
        const Icon = item.icon;
        const props = {
          'aria-current': isAdminNavigationLeafActive(item, pathname)
            ? ('page' as const)
            : undefined,
          onClick: onNavigate,
          className: 'console-link',
          activeOptions: { exact: true, includeSearch: false },
          children: (
            <>
              {Icon && <Icon className="size-4.5" aria-hidden="true" />}
              <span>{item.label}</span>
            </>
          ),
        };
        if (item.to === '/admin/problems')
          return <Link key={item.id} {...props} {...adminProblemListLink(problem)} />;
        if (item.to === '/admin/users')
          return <Link key={item.id} {...props} to={item.to} search={{ page: 1 }} />;
        return <Link key={item.id} {...props} to={item.to} />;
      })}
    </div>
  ));
}
