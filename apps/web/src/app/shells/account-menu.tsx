import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import {
  ArrowLeft,
  ChevronDown,
  ChevronsUpDown,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  LogIn,
  LogOut,
  RotateCcw,
  UserRound,
} from 'lucide-react';
import type { ReactElement } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { logout } from '@/features/auth/api/auth-api';
import { authKeys, sessionQueryOptions } from '@/features/auth/api/session-query';
import { authErrorMessage } from '@/features/auth/lib/auth-error-message';
import {
  isPasswordChangePath,
  passwordChangeSearch,
  safeReturnPath,
} from '@/features/auth/lib/safe-return-path';
import { ApiError } from '@/lib/api/api-client';
import { cn } from '@/lib/utils';

type AccountMenuProps = Readonly<{
  className?: string;
  compact?: boolean;
  showAdminEntry?: boolean;
  showSiteEntry?: boolean;
  /** `account`（默认）展示当前用户名；`workspace` 展示品牌入口；`sidebar-footer` 放在侧栏底部。 */
  trigger?: 'account' | 'workspace' | 'sidebar-footer';
}>;

type AccountMenuViewProps = Readonly<{
  adminLink: ReactElement;
  className?: string;
  compact?: boolean;
  defaultOpen?: boolean;
  logoutError: string | null;
  logoutState: 'error' | 'idle' | 'pending';
  onLogout: () => void;
  passwordChangeRequired: boolean;
  passwordLink: ReactElement;
  role: 'ADMIN' | 'USER';
  showAdminEntry?: boolean;
  showSiteEntry?: boolean;
  siteLink: ReactElement;
  trigger?: 'account' | 'workspace' | 'sidebar-footer';
  username: string;
}>;

function AccountMenuView({
  adminLink,
  className,
  compact = false,
  defaultOpen = false,
  logoutError,
  logoutState,
  onLogout,
  passwordChangeRequired,
  passwordLink,
  role,
  showAdminEntry = false,
  showSiteEntry = false,
  siteLink,
  trigger = 'account',
  username,
}: AccountMenuViewProps) {
  const hasLogoutError = logoutState === 'error';
  const triggerStatus =
    logoutState === 'pending'
      ? '退出中…'
      : hasLogoutError
        ? '退出失败'
        : passwordChangeRequired
          ? '需改密'
          : null;
  const triggerLabel = [
    `账号菜单，${username}`,
    logoutState === 'pending' ? '正在退出' : null,
    passwordChangeRequired ? '需要修改密码' : null,
    hasLogoutError ? '上次退出失败' : null,
  ]
    .filter(Boolean)
    .join('，');

  return (
    <div className={cn(trigger === 'account' && 'ml-auto shrink-0', 'min-w-0', className)}>
      <DropdownMenu defaultOpen={defaultOpen}>
        {trigger === 'sidebar-footer' ? (
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  'text-foreground rounded-field',
                  compact ? 'size-9 px-0' : 'h-9 w-full justify-start px-2.5 text-left',
                )}
                aria-label={triggerLabel}
                title={compact ? triggerLabel : undefined}
              />
            }
          >
            <UserRound aria-hidden="true" className="text-fg-2" />
            {compact ? null : (
              <>
                <span className="text-foreground min-w-0 truncate text-sm" title={username}>
                  {username}
                </span>
                {triggerStatus ? (
                  <span
                    className={cn(
                      'text-fg-meta text-tiny shrink-0',
                      hasLogoutError && 'text-destructive',
                    )}
                  >
                    {triggerStatus}
                  </span>
                ) : null}
                <ChevronsUpDown aria-hidden="true" className="text-fg-meta size-3.5 shrink-0" />
              </>
            )}
          </DropdownMenuTrigger>
        ) : trigger === 'workspace' ? (
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="text-foreground font-heading rounded-field max-w-full justify-start gap-2 px-2 text-sm"
                aria-label={triggerLabel}
              />
            }
          >
            <img src="/brand-mark.svg" alt="" className="size-5 shrink-0" />
            <span className="truncate">Cherry OJ</span>
            {triggerStatus ? (
              <span className={cn('text-fg-meta text-xs', hasLogoutError && 'text-destructive')}>
                {triggerStatus}
              </span>
            ) : null}
            <ChevronDown aria-hidden="true" className="text-fg-meta size-[14px]" />
          </DropdownMenuTrigger>
        ) : (
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="max-w-48 px-2"
                aria-label={triggerLabel}
              />
            }
          >
            <UserRound aria-hidden="true" />
            {triggerStatus ? (
              <span className={cn(hasLogoutError && 'text-destructive')}>{triggerStatus}</span>
            ) : (
              <span className="hidden max-w-28 truncate sm:inline" title={username}>
                {username}
              </span>
            )}
            <ChevronDown aria-hidden="true" className="hidden sm:block" />
          </DropdownMenuTrigger>
        )}
        <DropdownMenuContent
          side={trigger === 'sidebar-footer' ? 'top' : 'bottom'}
          align={trigger === 'sidebar-footer' ? 'start' : 'end'}
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              <span
                className="text-foreground font-heading max-w-48 truncate text-sm"
                title={username}
              >
                {username}
              </span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          {logoutError ? (
            <div role="alert" className="text-destructive py-1x px-2 text-xs">
              {logoutError}
            </div>
          ) : null}
          <DropdownMenuGroup>
            {showSiteEntry ? (
              <DropdownMenuLinkItem render={siteLink}>
                <ArrowLeft aria-hidden="true" />
                返回用户端
              </DropdownMenuLinkItem>
            ) : null}
            <DropdownMenuLinkItem render={passwordLink}>
              <KeyRound aria-hidden="true" />
              {passwordChangeRequired ? '请先修改密码' : '修改密码'}
            </DropdownMenuLinkItem>
            {showAdminEntry && role === 'ADMIN' ? (
              <DropdownMenuLinkItem render={adminLink}>
                <LayoutDashboard aria-hidden="true" />
                管理中心
              </DropdownMenuLinkItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuItem
            variant="danger"
            disabled={logoutState === 'pending'}
            onClick={onLogout}
          >
            <LogOut aria-hidden="true" />
            {logoutState === 'pending' ? '退出中…' : hasLogoutError ? '重试退出' : '退出登录'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function AccountMenu({
  className,
  compact = false,
  showAdminEntry = false,
  showSiteEntry = false,
  trigger = 'account',
}: AccountMenuProps) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const session = useQuery(sessionQueryOptions());
  const mutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.setQueryData(authKeys.session(), { authenticated: false });
      window.location.assign('/login');
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) {
        queryClient.setQueryData(authKeys.session(), { authenticated: false });
        window.location.assign('/login');
      }
    },
  });

  if (session.isPending) {
    return (
      <span
        role="status"
        className={cn(
          'text-fg-meta ml-auto inline-flex size-8 shrink-0 items-center justify-center',
          className,
        )}
      >
        <LoaderCircle
          aria-hidden="true"
          className="size-4 animate-spin motion-reduce:animate-none"
        />
        <span className="sr-only">正在检查登录状态…</span>
      </span>
    );
  }

  if (session.isError) {
    return (
      <Button
        className={cn('ml-auto shrink-0', compact && 'size-9 px-0', className)}
        variant="secondary"
        size="sm"
        aria-label="登录状态加载失败，重试"
        onClick={() => void session.refetch()}
      >
        <RotateCcw aria-hidden="true" />
        {compact ? null : <span className="max-sm:sr-only">重试</span>}
      </Button>
    );
  }

  if (!session.data.authenticated) {
    return (
      <Link
        to="/login"
        aria-label={compact ? '登录' : undefined}
        search={{
          returnTo: safeReturnPath(
            location.pathname === '/login' ? location.search.returnTo : location.href,
          ),
        }}
        className={buttonVariants({
          variant: 'secondary',
          size: 'sm',
          className: cn('ml-auto no-underline', compact ? 'size-9 px-0' : 'px-3.5', className),
        })}
      >
        {compact ? <LogIn aria-hidden="true" /> : '登录'}
      </Link>
    );
  }

  const { user } = session.data;

  return (
    <AccountMenuView
      {...(className === undefined ? {} : { className })}
      adminLink={<Link to="/admin" />}
      compact={compact}
      logoutError={mutation.isError ? authErrorMessage(mutation.error) : null}
      logoutState={mutation.isPending ? 'pending' : mutation.isError ? 'error' : 'idle'}
      onLogout={() => mutation.mutate()}
      passwordChangeRequired={user.passwordChangeRequired}
      passwordLink={
        <Link
          to="/account/password"
          search={passwordChangeSearch(
            isPasswordChangePath(location.href) ? location.search.returnTo : location.href,
          )}
        />
      }
      role={user.role}
      showAdminEntry={showAdminEntry}
      showSiteEntry={showSiteEntry}
      siteLink={<Link to="/" />}
      trigger={trigger}
      username={user.username}
    />
  );
}

export { AccountMenu, type AccountMenuProps, AccountMenuView, type AccountMenuViewProps };
