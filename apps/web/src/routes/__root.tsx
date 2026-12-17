import { I18nProvider, RouterProvider, Typography } from '@heroui/react';
import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Link, Outlet, useRouter } from '@tanstack/react-router';

import { Portal } from '@/app/shells/site/portal';

declare module '@heroui/react' {
  interface RouterConfig {
    routerOptions: { replace?: boolean; resetScroll?: boolean };
  }
}

type RouterContext = {
  queryClient: QueryClient;
};

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});

function RootLayout() {
  const router = useRouter();
  return (
    <I18nProvider locale="zh-CN">
      <RouterProvider navigate={(href, options) => void router.navigate({ href, ...options })}>
        <Outlet />
      </RouterProvider>
    </I18nProvider>
  );
}

function NotFoundPage() {
  return (
    <Portal>
      <div className="mx-auto grid max-w-lg gap-4 px-5 pt-16">
        <Typography
          type="h3"
          className="wrap-anywhere"
          render={({ children, ...props }) => <h1 {...props}>{children}</h1>}
        >
          页面不存在
        </Typography>
        <Link to="/" className="text-accent-soft-foreground underline underline-offset-4">
          返回首页
        </Link>
      </div>
    </Portal>
  );
}
