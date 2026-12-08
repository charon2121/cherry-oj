import { Outlet } from '@tanstack/react-router';
import { Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useState } from 'react';

import { HeaderActionsTarget, HeaderSlotProvider } from '@/components/ui/header-slot';
import { IconButton } from '@/components/ui/icon-button';
import { Container } from '@/components/ui/layout';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Sidebar } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';

import { AccountMenu } from './account-menu';
import { AdminBreadcrumbs } from './admin-breadcrumbs';
import { AdminNavigation } from './admin-navigation';
import { AppBrand } from './app-brand';
import { QuickNavigation } from './quick-navigation';
import { ThemeSwitcher } from './theme-switcher';

const sidebarPreferenceKey = 'cherry-oj.admin-sidebar-collapsed';

function readSidebarPreference() {
  try {
    return window.localStorage.getItem(sidebarPreferenceKey) === 'true';
  } catch {
    return false;
  }
}

function AdminSidebarFooter({ collapsed = false }: Readonly<{ collapsed?: boolean }>) {
  return (
    <div
      className={cn(
        'border-border-soft mx-3 flex shrink-0 items-center gap-1 border-t py-2.5',
        collapsed && 'flex-col gap-1.5',
      )}
    >
      <AccountMenu
        className={cn(!collapsed && 'flex-1')}
        compact={collapsed}
        showSiteEntry
        trigger="sidebar-footer"
      />
      <ThemeSwitcher className="rounded-field size-9 shrink-0" />
    </div>
  );
}

function AdminAppShell() {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarPreference);
  const SidebarToggleIcon = sidebarCollapsed ? PanelLeftOpen : PanelLeftClose;

  const toggleSidebar = () => {
    const collapsed = !sidebarCollapsed;
    setSidebarCollapsed(collapsed);
    try {
      window.localStorage.setItem(sidebarPreferenceKey, String(collapsed));
    } catch {
      // 浏览器禁用存储时，仍允许在当前页面切换侧栏。
    }
  };

  return (
    <HeaderSlotProvider>
      <div
        className={cn(
          'bg-background text-foreground duration-fast ease-standard grid min-h-dvh grid-rows-1 transition-none md:h-dvh md:overflow-hidden motion-safe:md:transition-[grid-template-columns]',
          sidebarCollapsed
            ? 'md:grid-cols-[var(--layout-admin-sidebar-collapsed)_minmax(0,1fr)]'
            : 'md:grid-cols-[var(--layout-sidebar)_minmax(0,1fr)]',
        )}
      >
        <a
          href="#admin-main"
          className="bg-surface-raised text-foreground focus-visible:outline-ring border-border-strong fixed top-2 left-2 z-60 h-px w-px overflow-hidden rounded-sm border whitespace-nowrap [clip:rect(0,0,0,0)] focus-visible:h-auto focus-visible:w-auto focus-visible:overflow-visible focus-visible:px-3 focus-visible:py-2 focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:[clip:auto]"
        >
          跳到主要内容
        </a>

        <Sidebar
          id="admin-desktop-sidebar"
          aria-label="管理导航"
          className="bg-panel border-border hidden w-full min-w-0 md:flex"
        >
          <div className="h-header border-border-soft flex shrink-0 items-center border-b px-3">
            <AppBrand
              iconOnly={sidebarCollapsed}
              destination="admin"
              className={cn(
                'rounded-field hover:bg-surface-translucent min-h-9 w-full px-2.5 [&_img]:size-6',
                sidebarCollapsed && 'justify-center px-0',
              )}
            />
          </div>
          <nav aria-label="管理侧栏导航" className="flex min-h-0 flex-1 flex-col">
            <AdminNavigation collapsed={sidebarCollapsed} />
          </nav>
          <AdminSidebarFooter collapsed={sidebarCollapsed} />
        </Sidebar>

        <div className="bg-surface-subtle grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[var(--layout-header)_minmax(0,1fr)] md:overflow-hidden">
          <header className="border-border-soft bg-panel sticky top-0 z-40 border-b">
            <Container className="h-full max-w-none">
              <div className="flex h-full min-w-0 flex-nowrap items-center gap-2">
                <IconButton
                  type="button"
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
                <IconButton
                  aria-controls="admin-desktop-sidebar"
                  aria-expanded={!sidebarCollapsed}
                  className="hidden shrink-0 md:inline-flex"
                  label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
                  shape="square"
                  onClick={toggleSidebar}
                >
                  <SidebarToggleIcon aria-hidden="true" />
                </IconButton>
                <AdminBreadcrumbs className="min-w-0 max-md:hidden" />
                <div className="ml-auto flex min-w-0 items-center gap-1 md:gap-2">
                  <HeaderActionsTarget className="flex min-w-0 items-center gap-2" />
                  <QuickNavigation scope="admin" />
                </div>
                <div className="flex items-center gap-1 md:hidden">
                  <ThemeSwitcher />
                  <AccountMenu className="ml-0" showSiteEntry />
                </div>
              </div>
            </Container>
          </header>
          {/* 为读屏提示等绝对定位元素提供定位基准，让它们随主内容滚动。 */}
          <main
            id="admin-main"
            tabIndex={-1}
            className="relative min-h-0 min-w-0 outline-none md:overflow-y-auto"
          >
            <Outlet />
          </main>
        </div>

        <Sheet open={navigationOpen} onOpenChange={setNavigationOpen}>
          <SheetContent aria-labelledby="admin-navigation-title" closeLabel="关闭管理导航">
            <SheetHeader className="border-border-soft border-b pr-12">
              <SheetTitle id="admin-navigation-title">管理导航</SheetTitle>
            </SheetHeader>
            <nav
              id="admin-mobile-navigation"
              aria-label="移动管理导航"
              className="flex min-h-0 flex-1 flex-col"
            >
              <AdminNavigation onNavigate={() => setNavigationOpen(false)} />
            </nav>
            <AdminSidebarFooter />
          </SheetContent>
        </Sheet>
      </div>
    </HeaderSlotProvider>
  );
}

export { AdminAppShell };
