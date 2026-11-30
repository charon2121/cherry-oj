import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'group/badge inline-flex min-h-6 w-fit max-w-full shrink-0 items-center justify-center gap-1.5 rounded-badge border border-transparent px-2.5 py-0.5 font-display text-xs leading-tight font-body whitespace-normal break-words transition-[color,background-color,border-color] duration-fast focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-ring aria-invalid:border-danger-border motion-reduce:transition-none [&>svg]:pointer-events-none [&>svg]:size-3 [&>svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground [a]:hover:bg-brand-surface-hover',
        secondary: 'bg-surface text-fg-2 [a]:hover:bg-surface-hover',
        destructive: 'bg-danger-solid text-danger-on-solid',
        outline: 'border-border-solid text-foreground [a]:hover:bg-surface-hover',
        ghost: '[a]:hover:bg-surface-hover',
        link: 'text-brand underline underline-offset-4',
        neutral: 'bg-surface text-fg-2',
        brand: 'bg-brand-soft text-on-brand-soft',
        success: 'bg-success-soft text-success',
        warning: 'bg-warning-soft text-warning',
        danger: 'bg-danger-soft text-danger',
        info: 'bg-info-soft text-info',
        special: 'bg-special-soft text-special',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

const dotToneClasses: Partial<Record<BadgeVariant, string>> = {
  brand: 'bg-brand-foreground',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-fg-meta',
  special: 'bg-special',
  success: 'bg-success',
  warning: 'bg-warning',
};

function Badge({
  children,
  className,
  dot = false,
  variant = 'neutral',
  render,
  ...props
}: useRender.ComponentProps<'span'> &
  VariantProps<typeof badgeVariants> &
  Readonly<{
    /** HeroSpace 彩点胶囊模式：柔和石墨底 + 彩色状态圆点 + 清晰前景文字。 */
    dot?: boolean;
  }>) {
  const resolvedVariant = variant ?? 'neutral';
  return useRender({
    defaultTagName: 'span',
    props: mergeProps<'span'>(
      {
        className: cn(badgeVariants({ variant: dot ? 'neutral' : resolvedVariant }), className),
        children: dot ? (
          <>
            <span
              aria-hidden="true"
              className={cn(
                'rounded-circle size-1.5 shrink-0',
                dotToneClasses[resolvedVariant] ?? 'bg-fg-meta',
              )}
            />
            <span>{children}</span>
          </>
        ) : (
          children
        ),
      },
      props,
    ),
    render,
    state: { slot: 'badge', variant: resolvedVariant },
  });
}

type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>;

export { Badge, type BadgeVariant, badgeVariants };
