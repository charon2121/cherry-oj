import '@/styles/workspace.css';
import '@/styles/authoring.css';

import { Outlet, useMatch } from '@tanstack/react-router';

import { AccountMenu } from '../account-menu';
import { AppBrand } from '../app-brand';
import { PhoneMenu } from '../phone-menu';
import { QuickNavigation } from '../quick-navigation';
import { ThemeSwitcher } from '../theme-switcher';
import { AdminNavigation } from './admin-navigation';

function Utilities() {
  return (
    <div className="console-tools">
      <AccountMenu className="ml-0 min-w-0 shrink" showSiteEntry />
      <ThemeSwitcher />
    </div>
  );
}
export function Console() {
  const editing = useMatch({ from: '/admin/problems/$problemId', shouldThrow: false });
  return (
    <div className="console" data-writing={editing ? 'true' : undefined}>
      <a
        href="#admin-main"
        className="focus:bg-background sr-only focus:not-sr-only focus:fixed focus:z-60 focus:p-2"
      >
        跳到主要内容
      </a>
      <header className="console-rail">
        <PhoneMenu name="管理导航" className="md:hidden">
          {(close) => (
            <>
              <nav
                aria-label="移动管理导航"
                className="grid min-h-0 flex-1 content-start gap-5 overflow-auto"
              >
                <AdminNavigation onNavigate={close} />
              </nav>
              <Utilities />
            </>
          )}
        </PhoneMenu>
        <AppBrand destination="admin" className="console-brand" />
        <QuickNavigation scope="admin" className="console-quick" />
        <nav
          aria-label="管理主导航"
          className="hidden min-h-0 flex-1 content-start gap-6 overflow-y-auto md:grid"
        >
          <AdminNavigation />
        </nav>
        <Utilities />
      </header>
      <main
        tabIndex={-1}
        id="admin-main"
        className="bg-background relative min-h-0 min-w-0 overflow-auto outline-none"
      >
        <Outlet />
      </main>
    </div>
  );
}
