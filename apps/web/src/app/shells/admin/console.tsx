import '@/styles/workspace.css';
import '@/styles/authoring.css';

import { useQuery } from '@tanstack/react-query';
import { Link, Outlet } from '@tanstack/react-router';

import { sessionQueryOptions } from '@/features/auth/api/session-query';
import { AdminIdContext } from '@/features/auth/lib/admin-id';

import { AccountMenu } from '../account-menu';
import { AppBrand } from '../app-brand';
import { PhoneMenu } from '../phone-menu';
import { QuickNavigation } from '../quick-navigation';
import { ThemePalette } from '../theme-palette';
import { ThemeSwitcher } from '../theme-switcher';
import { AdminNavigation } from './admin-navigation';

function Utilities({ mobile = false }: { mobile?: boolean }) {
  return (
    <div className="console-tools">
      <AccountMenu className="ml-0 min-w-0 shrink" showSiteEntry />
      <ThemePalette className={mobile ? '' : 'max-md:hidden'} />
      <ThemeSwitcher />
    </div>
  );
}

export function Console() {
  const { data } = useQuery(sessionQueryOptions());
  const admin =
    data?.authenticated &&
    data.user.role === 'ADMIN' &&
    data.user.status === 'ACTIVE' &&
    !data.user.passwordChangeRequired
      ? data.user
      : undefined;
  return (
    <div className="console">
      <a
        href="#admin-main"
        className="focus:bg-background sr-only focus:not-sr-only focus:fixed focus:z-60 focus:p-2"
      >
        跳到主要内容
      </a>
      <header className="console-header @container">
        <PhoneMenu name="管理导航" className="md:hidden">
          {(close) => (
            <>
              <nav
                aria-label="移动管理导航"
                className="grid min-h-0 flex-1 content-start gap-5 overflow-auto"
              >
                <AdminNavigation onNavigate={close} />
              </nav>
              <Utilities mobile />
            </>
          )}
        </PhoneMenu>
        <AppBrand
          destination="admin"
          className="md:mx-5 md:min-h-14 max-md:@max-[16rem]:w-6 max-md:@max-[12rem]:hidden"
        />
        <QuickNavigation className="console-quick" />
        <nav aria-label="管理主导航" className="console-navigation">
          <AdminNavigation />
        </nav>
        <Utilities />
      </header>
      <main
        tabIndex={-1}
        id="admin-main"
        className="relative min-h-0 min-w-0 overflow-auto outline-none"
      >
        <div className="mx-auto w-full max-w-7xl px-4 has-[[data-agent-workspace]]:h-full has-[[data-agent-workspace]]:max-w-none has-[[data-agent-workspace]]:px-0 sm:px-8">
          {admin ? (
            <AdminIdContext key={admin.id} value={admin.id}>
              <Outlet />
            </AdminIdContext>
          ) : (
            <Link to="/">登录状态已变化，返回首页</Link>
          )}
        </div>
      </main>
    </div>
  );
}
