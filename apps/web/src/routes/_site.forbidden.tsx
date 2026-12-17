import { Typography } from '@heroui/react';
import { createFileRoute, Link } from '@tanstack/react-router';

export const Route = createFileRoute('/_site/forbidden')({ component: ForbiddenPage });

function ForbiddenPage() {
  return (
    <div className="mx-auto grid max-w-lg gap-4 px-5 pt-16">
      <Typography
        type="h3"
        className="wrap-anywhere"
        render={({ children, ...props }) => <h1 {...props}>{children}</h1>}
      >
        无权访问
      </Typography>
      <Link to="/" className="text-accent-soft-foreground underline underline-offset-4">
        返回首页
      </Link>
    </div>
  );
}
