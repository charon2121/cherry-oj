import { Link, useLocation } from '@tanstack/react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';

import {
  adminNavigationEntries,
  type AdminNavigationGroup,
  type AdminNavigationLeaf,
  isAdminNavigationGroup,
  isAdminNavigationGroupActive,
  isAdminNavigationLeafActive,
} from './admin-navigation-model';

const navigationItemClasses =
  'relative min-h-10 gap-3 border-0 hover:bg-surface-translucent data-[active]:bg-surface data-[active]:[&_svg]:text-current focus-visible:outline-offset-[-1px] after:pointer-events-none after:absolute after:inset-y-3 after:left-0 after:hidden after:border-l-2 after:border-current after:content-[""] aria-[current=page]:after:block [&_svg]:size-4.5';

const workspaceIds = new Set(['dashboard', 'problems']);
const workspaceEntries = adminNavigationEntries.filter((entry) => workspaceIds.has(entry.id));
const platformEntries = adminNavigationEntries.filter((entry) => !workspaceIds.has(entry.id));
const sectionActiveOptions = { includeSearch: false };

type AdminNavigationProps = Readonly<{
  collapsed?: boolean;
  onNavigate?: () => void;
}>;

type AdminNavigationLeafLinkProps = Readonly<{
  item: AdminNavigationLeaf;
  collapsed?: boolean;
  nested?: boolean;
  onNavigate: (() => void) | undefined;
  pathname: string;
}>;

function AdminNavigationLeafLink({
  item,
  collapsed = false,
  nested = false,
  onNavigate,
  pathname,
}: AdminNavigationLeafLinkProps) {
  const active = isAdminNavigationLeafActive(item, pathname);
  const Icon = item.icon;
  const link =
    item.to === '/admin' ? (
      <Link to="/admin" activeOptions={{ ...sectionActiveOptions, exact: true }} />
    ) : item.to === '/admin/users' ? (
      <Link to="/admin/users" search={{ page: 1 }} activeOptions={sectionActiveOptions} />
    ) : item.to === '/admin/languages' ? (
      <Link to="/admin/languages" activeOptions={sectionActiveOptions} />
    ) : (
      <Link
        to="/admin/problems"
        search={{ page: 1, q: '', status: 'ALL' }}
        activeOptions={sectionActiveOptions}
      />
    );
  const content = (
    <>
      {Icon ? <Icon aria-hidden="true" /> : null}
      {collapsed ? null : <span>{item.label}</span>}
    </>
  );

  if (nested) {
    return (
      <SidebarMenuSubItem>
        <SidebarMenuSubButton
          render={link}
          className={navigationItemClasses}
          isActive={active}
          aria-current={active ? 'page' : undefined}
          onClick={onNavigate}
        >
          {content}
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    );
  }

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={link}
        className={cn(navigationItemClasses, collapsed && 'justify-center gap-0 px-0')}
        isActive={active}
        aria-current={active ? 'page' : undefined}
        aria-label={collapsed ? item.label : undefined}
        title={collapsed ? item.label : undefined}
        onClick={onNavigate}
      >
        {content}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

type AdminNavigationGroupItemProps = Readonly<{
  group: AdminNavigationGroup;
  onNavigate: (() => void) | undefined;
  pathname: string;
}>;

function AdminNavigationGroupItem({ group, onNavigate, pathname }: AdminNavigationGroupItemProps) {
  const [userOpened, setUserOpened] = useState(false);
  const active = isAdminNavigationGroupActive(group, pathname);
  const expanded = active || userOpened;
  const Icon = group.icon;

  return (
    <SidebarMenuItem>
      <Collapsible
        open={expanded}
        onOpenChange={(open) => {
          if (!active) setUserOpened(open);
        }}
      >
        <CollapsibleTrigger
          render={
            <SidebarMenuButton
              className={navigationItemClasses}
              isActive={active}
              aria-label={group.label}
            />
          }
        >
          <Icon aria-hidden="true" />
          <span>{group.label}</span>
          {expanded ? (
            <ChevronDown aria-hidden="true" className="ml-auto" />
          ) : (
            <ChevronRight aria-hidden="true" className="ml-auto" />
          )}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {group.children.map((item) => (
              <AdminNavigationLeafLink
                key={item.id}
                item={item}
                nested
                onNavigate={onNavigate}
                pathname={pathname}
              />
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuItem>
  );
}

function AdminNavigation({ collapsed = false, onNavigate }: AdminNavigationProps) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const workspaceLabel = useId();
  const platformLabel = useId();
  const groupLabelClasses = cn(
    'px-3 py-0 text-xs tracking-normal normal-case',
    collapsed && 'sr-only',
  );

  const renderEntries = (entries: readonly (typeof adminNavigationEntries)[number][]) =>
    entries.map((entry) =>
      isAdminNavigationGroup(entry) ? (
        <AdminNavigationGroupItem
          key={entry.id}
          group={entry}
          onNavigate={onNavigate}
          pathname={pathname}
        />
      ) : (
        <AdminNavigationLeafLink
          key={entry.id}
          item={entry}
          collapsed={collapsed}
          onNavigate={onNavigate}
          pathname={pathname}
        />
      ),
    );

  return (
    <SidebarContent className={cn('gap-5 pt-5', collapsed && 'gap-3 pt-3')}>
      <SidebarGroup role="group" aria-labelledby={workspaceLabel}>
        <SidebarGroupLabel id={workspaceLabel} className={groupLabelClasses}>
          工作台
        </SidebarGroupLabel>
        <SidebarMenu>{renderEntries(workspaceEntries)}</SidebarMenu>
      </SidebarGroup>
      {collapsed ? (
        <div className="border-border-soft mx-2 shrink-0 border-t" aria-hidden="true" />
      ) : null}
      <SidebarGroup role="group" aria-labelledby={platformLabel}>
        <SidebarGroupLabel id={platformLabel} className={groupLabelClasses}>
          平台配置
        </SidebarGroupLabel>
        <SidebarMenu>{renderEntries(platformEntries)}</SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
  );
}

export { AdminNavigation, type AdminNavigationProps };
