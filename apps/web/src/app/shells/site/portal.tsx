import { cn } from '@heroui/react';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';

import { ProblemHeaderTarget } from '@/features/problems/components/problem-header-context';

import { AccountMenu } from '../account-menu';
import { AppBrand } from '../app-brand';
import { PhoneMenu } from '../phone-menu';
import { ThemePalette } from '../theme-palette';
import { ThemeSwitcher } from '../theme-switcher';
import { siteNavigationItems } from './site-navigation';

function Destinations({ close }: { close?: () => void }) {
  return (
    <nav
      aria-label={close ? '移动主导航' : '主导航'}
      className={close ? 'grid gap-1' : 'hidden h-full items-stretch gap-2 sm:flex'}
    >
      {siteNavigationItems.map(({ id, label, to }) => (
        <Link
          key={id}
          to={to}
          {...(to === '/problems' ? { search: { sort: 'UPDATED_DESC', size: 20 } } : {})}
          activeProps={{ 'aria-current': 'page' }}
          activeOptions={{ exact: to === '/', includeSearch: false }}
          onClick={close}
          className={cn(
            'text-foreground/70 hover:text-foreground aria-[current=page]:text-foreground relative flex items-center text-sm after:absolute after:hidden after:border-current focus-visible:outline-offset-[-2px] aria-[current=page]:font-semibold aria-[current=page]:after:block',
            close
              ? 'min-h-11 rounded-lg px-3 after:inset-y-2 after:left-0 aria-[current=page]:after:border-l-2'
              : 'px-3 after:inset-x-2 after:bottom-0 aria-[current=page]:after:border-b-2',
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
export function Portal({ children }: { children?: ReactNode }) {
  const [problemHeader, setProblemHeader] = useState<HTMLDivElement | null>(null);
  const study = useRouterState({
    select: (s) => /^\/problems\/[^/]+\/?$/.test(s.location.pathname),
  });
  return (
    <div
      className={cn(
        'bg-background text-foreground flex min-w-0 flex-col',
        study ? 'h-dvh overflow-hidden' : 'min-h-svh',
      )}
    >
      <a
        href="#site-main"
        className="focus:bg-background sr-only focus:not-sr-only focus:fixed focus:z-60 focus:p-2"
      >
        跳到主要内容
      </a>
      <header
        className={cn('bg-background @container sticky top-0 z-40 shrink-0', !study && 'border-b')}
      >
        <div
          className={cn(
            'mx-auto flex items-center gap-1.5 px-3 sm:gap-5 sm:px-6',
            study
              ? 'min-h-12 gap-1 px-2 sm:gap-2 sm:px-4 @max-[16rem]:flex-wrap'
              : 'h-14 max-w-7xl',
          )}
        >
          <PhoneMenu name="主导航" className="sm:hidden">
            {(close) => (
              <>
                <Destinations close={close} />
                <ThemePalette mobile />
              </>
            )}
          </PhoneMenu>
          <AppBrand iconOnly={study} className={cn(study && 'max-sm:hidden')} />
          {study ? (
            <div
              ref={setProblemHeader}
              className="min-w-0 flex-1 @max-[16rem]:order-last @max-[16rem]:basis-full"
            />
          ) : (
            <Destinations />
          )}

          <div className={cn('ml-auto flex shrink-0 items-center gap-0.5', !study && 'sm:gap-2')}>
            <ThemePalette className="max-sm:hidden" />
            <ThemeSwitcher />
            <AccountMenu className="ml-0" compact={study} showAdminEntry />
          </div>
        </div>
      </header>
      <main id="site-main" tabIndex={-1} className="min-h-0 min-w-0 flex-1 outline-none">
        <ProblemHeaderTarget value={problemHeader}>{children ?? <Outlet />}</ProblemHeaderTarget>
      </main>
    </div>
  );
}
