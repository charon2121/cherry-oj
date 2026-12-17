import { cn } from '@heroui/react';
import { Link } from '@tanstack/react-router';

type AppBrandProps = Readonly<{
  className?: string;
  destination?: 'admin' | 'site';
  iconOnly?: boolean;
}>;

function BrandName({ iconOnly }: Readonly<{ iconOnly: boolean }>) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {/* 标志：通过的勾上挂一颗樱桃。与 favicon 是同一个文件（public/brand-mark.svg）。 */}
      <img src="/brand-mark.svg" alt="" className="size-6 shrink-0" />
      {iconOnly ? null : <span className="truncate">Cherry OJ</span>}
    </span>
  );
}

function AppBrand({ className, destination = 'site', iconOnly = false }: AppBrandProps) {
  const classes = cn(
    'text-foreground visited:text-foreground focus-visible:outline-focus inline-flex min-h-8 min-w-0 shrink-0 items-center gap-2 rounded-xs font-sans font-semibold tracking-tight no-underline transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-0 motion-reduce:transition-none',
    destination === 'admin' ? 'text-lg' : 'text-base',
    className,
  );

  if (destination === 'admin') {
    return (
      <Link
        to="/admin"
        activeOptions={{ exact: true }}
        className={classes}
        aria-label="Cherry OJ 管理中心"
      >
        <BrandName iconOnly={iconOnly} />
      </Link>
    );
  }

  return (
    <Link to="/" className={classes} aria-label="Cherry OJ 首页">
      <BrandName iconOnly={iconOnly} />
    </Link>
  );
}

export { AppBrand, type AppBrandProps };
