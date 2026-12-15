import { createFileRoute, Link } from '@tanstack/react-router';

export const Route = createFileRoute('/_site/forbidden')({ component: ForbiddenPage });

function ForbiddenPage() {
  return (
    <div className="mx-auto grid max-w-lg gap-4 px-5 pt-16">
      <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">无权访问</h1>
      <Link to="/" className="text-primary underline underline-offset-4">
        返回首页
      </Link>
    </div>
  );
}
