import { Link } from '@tanstack/react-router';

import { cn } from '@/lib/utils';

import { siteNavigationItems } from './site-navigation';

type SitePrimaryNavigationProps = Readonly<{
  id?: string;
  onNavigate?: () => void;
  variant?: 'desktop' | 'mobile';
}>;

function SitePrimaryNavigation({
  id,
  onNavigate,
  variant = 'desktop',
}: SitePrimaryNavigationProps) {
  return (
    <nav
      id={id}
      aria-label={variant === 'mobile' ? '移动主导航' : '主导航'}
      className={cn(
        variant === 'desktop' ? 'hidden h-full items-stretch gap-1 sm:flex' : 'grid gap-1 p-3',
      )}
    >
      {siteNavigationItems.map((item) => (
        <Link
          key={item.id}
          to={item.to}
          activeOptions={{ exact: item.to === '/', includeSearch: false }}
          {...(item.to === '/problems'
            ? { search: { sort: 'UPDATED_DESC' as const, size: 20 } }
            : {})}
          activeProps={{ 'aria-current': 'page' }}
          className={cn(
            'focus-visible:outline-ring hover:text-foreground text-fg-muted aria-[current=page]:text-foreground aria-[current=page]:font-heading duration-fast group relative flex items-center text-sm no-underline transition-colors after:pointer-events-none after:absolute after:hidden after:border-current after:content-[""] focus-visible:outline-1 focus-visible:outline-offset-[-1px] aria-[current=page]:after:block motion-reduce:transition-none',
            variant === 'desktop'
              ? 'px-1 after:inset-x-3.5 after:bottom-0 after:border-b-2'
              : 'hover:bg-surface rounded-field min-h-10 w-full px-3.5 after:inset-y-3 after:left-0 after:border-l-2',
          )}
          onClick={onNavigate}
        >
          <span
            className={cn(
              variant === 'desktop' &&
                'group-hover:bg-surface rounded-field duration-fast px-2.5 py-1.5 transition-colors motion-reduce:transition-none',
            )}
          >
            {item.label}
          </span>
        </Link>
      ))}
    </nav>
  );
}

export { SitePrimaryNavigation, type SitePrimaryNavigationProps };
