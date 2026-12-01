import { Outlet } from '@tanstack/react-router';
import { Menu } from 'lucide-react';
import { useState } from 'react';

import { HeaderActionsTarget, HeaderSlotProvider } from '@/components/ui/header-slot';
import { IconButton } from '@/components/ui/icon-button';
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
      <div className="bg-background text-foreground grid min-h-svh grid-rows-1 md:h-svh md:grid-cols-[var(--layout-sidebar)_minmax(0,1fr)] md:overflow-hidden">
        <a
          href="#admin-main"
          className="bg-surface-raised text-foreground focus-visible:outline-ring border-border-strong fixed top-2 left-2 z-60 h-px w-px overflow-hidden rounded-sm border whitespace-nowrap [clip:rect(0,0,0,0)] focus-visible:h-auto focus-visible:w-auto focus-visible:overflow-visible focus-visible:px-3 focus-visible:py-2 focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:[clip:auto]"
        >
          跳到主要内容
        </a>

        <Sidebar
          aria-label="管理导航"
          className="bg-panel border-border md:rounded-l-card hidden md:flex md:border"
        >
          <div className="h-header flex shrink-0 items-center px-3">
            <AppBrand
              destination="admin"
              className="rounded-field hover:bg-surface-subtle [&_img]:rounded-item [&_img]:bg-brand-soft w-full p-1.5 [&_img]:size-8 [&_img]:p-1.5"
            />
          </div>
          <nav aria-label="管理侧栏导航" className="contents">
            <AdminNavigation />
          </nav>
          <div className="bg-surface-subtle border-border-soft rounded-card m-3 mt-auto flex shrink-0 items-center gap-1.5 border p-1.5">
            <AccountMenu className="min-w-0 flex-1" showSiteEntry trigger="sidebar-footer" />
            <ThemeSwitcher className="shrink-0" />
          </div>
        </Sidebar>

        <div className="bg-surface-subtle border-border md:rounded-r-card grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[var(--layout-header)_minmax(0,1fr)] md:overflow-hidden md:border-y md:border-r">
          <header className="border-border-soft bg-panel sticky top-0 z-40 border-b">
            <Container className="h-full max-w-none">
              <div className="flex h-full min-w-0 flex-nowrap items-center gap-2">
                <IconButton
                  type="button"
                  variant="secondary"
                  size="lg"
                  shape="square"
                  className="shrink-0 md:hidden"
                  label="打开管理导航"
                  aria-expanded={navigationOpen}
                  aria-controls="admin-mobile-navigation"
                  onClick={() => setNavigationOpen(true)}
                >
                  <Menu aria-hidden="true" />
                </IconButton>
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
            <nav
              id="admin-mobile-navigation"
              aria-label="移动管理导航"
              className="flex min-h-0 flex-1 flex-col"
            >
              <AdminNavigation onNavigate={() => setNavigationOpen(false)} />
            </nav>
          </SheetContent>
        </Sheet>
      </div>
    </HeaderSlotProvider>
  );
}

export { AdminAppShell };
