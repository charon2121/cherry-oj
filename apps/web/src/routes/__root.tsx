import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Link, Outlet } from '@tanstack/react-router';

import { Portal } from '@/app/shells/site/portal';

type RouterContext = {
  queryClient: QueryClient;
};

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});

function RootLayout() {
  return <Outlet />;
}

function NotFoundPage() {
  return (
    <Portal>
      <div className="mx-auto grid max-w-lg gap-4 px-5 pt-16">
        <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">页面不存在</h1>
        <Link to="/" className="text-primary underline underline-offset-4">
          返回首页
        </Link>
      </div>
    </Portal>
  );
}
