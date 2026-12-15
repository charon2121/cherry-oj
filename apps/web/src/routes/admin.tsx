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
    <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">管理页面不存在</h1>
          <div className="text-muted-foreground mt-1 text-sm">请检查地址，或回到总览继续工作。</div>
        </div>
      </header>
      <div className="min-w-0">
        <Link
          className={
            'text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
          }
          to="/admin"
        >
          返回总览
        </Link>
      </div>
    </div>
  );
}
