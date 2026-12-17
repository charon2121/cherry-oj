import { Typography } from '@heroui/react';
import { createFileRoute, Link } from '@tanstack/react-router';

import { Console } from '@/app/shells/admin/console';
import { requireAdmin } from '@/features/auth/lib/route-guards';

export const Route = createFileRoute('/admin')({
  beforeLoad: ({ context, location }) => requireAdmin(context.queryClient, location.href),
  component: Console,
  notFoundComponent: AdminNotFoundPage,
});

function AdminNotFoundPage() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 py-6 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Typography
            type="h3"
            className="wrap-anywhere"
            render={({ children, ...props }) => <h1 {...props}>{children}</h1>}
          >
            管理页面不存在
          </Typography>
          <Typography type="body-sm" color="muted" className="mt-1">
            请检查地址，或回到总览继续工作。
          </Typography>
        </div>
      </header>
      <div className="min-w-0">
        <Link
          className={
            'text-accent-soft-foreground inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
          }
          to="/admin"
        >
          返回总览
        </Link>
      </div>
    </div>
  );
}
