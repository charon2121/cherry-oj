import { Link, Outlet } from '@tanstack/react-router';
import { Menu } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { HeaderActionsTarget, HeaderSlotProvider } from '@/components/ui/header-slot';
import { Container } from '@/components/ui/layout';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Sidebar } from '@/components/ui/sidebar';

import { AccountMenu } from './account-menu';
import { AdminBreadcrumbs } from './admin-breadcrumbs';
import { AdminNavigation } from './admin-navigation';
import { AppBrand } from './app-brand';
import { ThemeSwitcher } from './theme-switcher';

function AdminAppShell() {
  const [navigationOpen, setNavigationOpen] = useState(false);

  return (
    <HeaderSlotProvider>
      <div className="bg-background text-foreground grid min-h-svh grid-rows-[auto_minmax(0,1fr)] md:h-svh md:grid-cols-[var(--layout-sidebar)_minmax(0,1fr)] md:grid-rows-1 md:overflow-hidden">
        <a
          href="#admin-main"
          className="bg-surface-raised text-foreground focus-visible:outline-ring border-border-strong fixed top-2 left-2 z-60 h-px w-px overflow-hidden rounded-sm border whitespace-nowrap [clip:rect(0,0,0,0)] focus-visible:h-auto focus-visible:w-auto focus-visible:overflow-visible focus-visible:px-3 focus-visible:py-2 focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:[clip:auto]"
        >
          跳到主要内容
        </a>

        <Sidebar aria-label="管理导航" className="hidden md:flex">
          <div className="h-header flex shrink-0 items-center px-3">
            <Link
              to="/admin"
              className="hover:bg-surface-subtle duration-fast rounded-field flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 no-underline transition-colors motion-reduce:transition-none"
            >
              <img src="/brand-mark.svg" alt="" className="size-5 shrink-0" />
              <span className="text-foreground font-heading truncate text-sm">Cherry OJ</span>
            </Link>
          </div>
          <nav aria-label="管理侧栏导航" className="contents">
            <AdminNavigation />
          </nav>
          <div className="mt-auto flex shrink-0 items-center gap-1.5 p-2.5">
            <AccountMenu className="min-w-0 flex-1" showSiteEntry trigger="sidebar-footer" />
            <ThemeSwitcher className="shrink-0" />
          </div>
        </Sidebar>

        <div className="bg-background grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[var(--layout-header)_minmax(0,1fr)] md:overflow-hidden">
          <header className="border-border-soft bg-background sticky top-0 z-40 border-b">
            <Container className="h-full max-w-none">
              <div className="flex h-full min-w-0 flex-nowrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="md:hidden"
                  aria-label="打开管理导航"
                  aria-expanded={navigationOpen}
                  aria-controls="admin-mobile-navigation"
                  onClick={() => setNavigationOpen(true)}
                >
                  <Menu aria-hidden="true" />
                  <span className="max-sm:sr-only">导航</span>
                </Button>
                <div className="md:hidden">
                  <AppBrand destination="admin" />
                </div>
                <AdminBreadcrumbs className="min-w-0 max-md:hidden" />
                <HeaderActionsTarget className="ml-auto flex min-w-0 items-center gap-2" />
                <div className="flex items-center gap-1 md:hidden">
                  <ThemeSwitcher />
                  <AccountMenu className="ml-0" showSiteEntry />
                </div>
              </div>
            </Container>
          </header>
          <main
            id="admin-main"
            tabIndex={-1}
            className="min-h-0 min-w-0 outline-none md:overflow-y-auto"
          >
            <Outlet />
          </main>
        </div>

        <Sheet open={navigationOpen} onOpenChange={setNavigationOpen}>
          <SheetContent aria-labelledby="admin-navigation-title" closeLabel="关闭管理导航">
            <SheetHeader>
              <SheetTitle id="admin-navigation-title">管理导航</SheetTitle>
            </SheetHeader>
            <nav id="admin-mobile-navigation" aria-label="移动管理导航" className="min-h-0 flex-1">
              <AdminNavigation onNavigate={() => setNavigationOpen(false)} />
            </nav>
          </SheetContent>
        </Sheet>
      </div>
    </HeaderSlotProvider>
  );
}

export { AdminAppShell };
