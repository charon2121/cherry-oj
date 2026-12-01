import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

function Sidebar({ className, ...props }: ComponentProps<'aside'>) {
  return (
    <aside
      data-slot="sidebar"
      className={cn(
        'text-sidebar-foreground w-sidebar border-border-soft bg-background flex min-h-0 flex-col border-r',
        className,
      )}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-content"
      className={cn('flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-3', className)}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      data-slot="sidebar-group"
      className={cn('grid min-w-0 gap-1.5', className)}
      {...props}
    />
  );
}

function SidebarGroupLabel({ children, className, ...props }: ComponentProps<'h2'>) {
  return (
    <h2
      data-slot="sidebar-group-label"
      className={cn(
        'font-body text-fg-meta text-tiny tracking-eyebrow px-2.5 py-0.5 uppercase',
        className,
      )}
      {...props}
    >
      {children}
    </h2>
  );
}

function SidebarMenu({ className, ...props }: ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu"
      className={cn('grid min-w-0 list-none gap-1 p-0', className)}
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: ComponentProps<'li'>) {
  return <li data-slot="sidebar-menu-item" className={cn('min-w-0', className)} {...props} />;
}

const menuItemClasses =
  'flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-field border border-transparent px-3 text-left text-sm font-body text-fg-muted transition-[background-color,color,border-color] duration-fast hover:bg-surface-subtle hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-ring data-[active]:border-border-soft data-[active]:bg-surface data-[active]:text-foreground data-[active]:font-heading data-[active]:[&_svg]:text-brand motion-reduce:transition-none [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:transition-colors';

type SidebarMenuButtonProps = useRender.ComponentProps<'button'> &
  ComponentProps<'button'> &
  Readonly<{ isActive?: boolean }>;

function SidebarMenuButton({
  className,
  isActive = false,
  render,
  ...props
}: SidebarMenuButtonProps) {
  return useRender({
    defaultTagName: 'button',
    render,
    props: mergeProps<'button'>(
      {
        className: cn(menuItemClasses, className),
      },
      props,
    ),
    state: { active: isActive, slot: 'sidebar-menu-button' },
  });
}

function SidebarMenuSub({ className, ...props }: ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      className={cn('ml-5 grid min-w-0 list-none gap-1 py-1 pl-3', className)}
      {...props}
    />
  );
}

function SidebarMenuSubItem({ className, ...props }: ComponentProps<'li'>) {
  return <li data-slot="sidebar-menu-sub-item" className={cn('min-w-0', className)} {...props} />;
}

type SidebarMenuSubButtonProps = useRender.ComponentProps<'a'> &
  ComponentProps<'a'> &
  Readonly<{ isActive?: boolean }>;

function SidebarMenuSubButton({
  className,
  isActive = false,
  render,
  ...props
}: SidebarMenuSubButtonProps) {
  return useRender({
    defaultTagName: 'a',
    render,
    props: mergeProps<'a'>(
      {
        className: cn(menuItemClasses, className),
      },
      props,
    ),
    state: { active: isActive, slot: 'sidebar-menu-sub-button' },
  });
}

export {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  type SidebarMenuButtonProps,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  type SidebarMenuSubButtonProps,
  SidebarMenuSubItem,
};
