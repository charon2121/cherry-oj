import { Link } from '@tanstack/react-router';

import { cn } from '@/lib/utils';

type AppBrandProps = Readonly<{
  className?: string;
  destination?: 'admin' | 'site';
  iconOnly?: boolean;
}>;

function BrandName({
  iconOnly,
  plainMark = false,
}: Readonly<{ iconOnly: boolean; plainMark?: boolean }>) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {/* 标志：通过的勾上挂一颗樱桃。与 favicon 是同一个文件（public/brand-mark.svg）。 */}
      <img
        src={plainMark ? '/brand-mark.svg#plain' : '/brand-mark.svg'}
        alt=""
        className="size-5 shrink-0"
      />
      {iconOnly ? null : <span className="truncate">Cherry OJ</span>}
    </span>
  );
}

function AppBrand({ className, destination = 'site', iconOnly = false }: AppBrandProps) {
  const classes = cn(
    'text-foreground visited:text-foreground focus-visible:outline-ring inline-flex min-h-8 min-w-0 shrink-0 items-center gap-2 rounded-xs font-display font-heading tracking-heading no-underline transition-colors duration-fast focus-visible:outline-1 focus-visible:outline-offset-0 motion-reduce:transition-none',
    destination === 'admin' ? 'px-1 text-sm' : 'text-base',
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
        <BrandName iconOnly={iconOnly} plainMark />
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
