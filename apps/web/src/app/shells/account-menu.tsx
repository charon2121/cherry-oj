import { Button, buttonVariants, cn, Dropdown, Header, Spinner } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import {
  ArrowLeft,
  ChevronDown,
  KeyRound,
  LayoutDashboard,
  LogIn,
  LogOut,
  RotateCcw,
  UserRound,
} from 'lucide-react';

import { logout } from '@/features/auth/api/auth-api';
import { authKeys, sessionQueryOptions } from '@/features/auth/api/session-query';
import { authErrorMessage } from '@/features/auth/lib/auth-error-message';
import {
  isPasswordChangePath,
  passwordChangeSearch,
  safeReturnPath,
} from '@/features/auth/lib/safe-return-path';
import { ApiError } from '@/lib/api/api-client';

type AccountMenuProps = Readonly<{
  className?: string;
  compact?: boolean;
  showAdminEntry?: boolean;
  showSiteEntry?: boolean;
  /** `account`（默认）展示当前用户名；`workspace` 展示品牌入口。 */
  trigger?: 'account' | 'workspace';
}>;

type AccountMenuViewProps = Readonly<{
  adminHref: string;
  className?: string;
  defaultOpen?: boolean;
  logoutError: string | null;
  logoutState: 'error' | 'idle' | 'pending';
  onLogout: () => void;
  passwordChangeRequired: boolean;
  passwordHref: string;
  role: 'ADMIN' | 'USER';
  showAdminEntry?: boolean;
  showSiteEntry?: boolean;
  siteHref: string;
  trigger?: 'account' | 'workspace';
  username: string;
}>;

function AccountMenuView({
  adminHref,
  className,
  defaultOpen = false,
  logoutError,
  logoutState,
  onLogout,
  passwordChangeRequired,
  passwordHref,
  role,
  showAdminEntry = false,
  showSiteEntry = false,
  siteHref,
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
      <Dropdown defaultOpen={defaultOpen}>
        <Button
          variant="ghost"
          className={
            trigger === 'workspace'
              ? 'max-w-full justify-start px-2 font-semibold'
              : 'max-w-full px-2'
          }
          aria-label={triggerLabel}
        >
          {trigger === 'workspace' ? (
            <>
              <img src="/brand-mark.svg" alt="" className="size-5 shrink-0" />
              <span className="truncate">Cherry OJ</span>
              {triggerStatus ? (
                <span
                  className={cn(
                    'text-muted text-xs',
                    hasLogoutError && 'text-danger-soft-foreground',
                  )}
                >
                  {triggerStatus}
                </span>
              ) : null}
              <ChevronDown aria-hidden="true" className="text-muted" />
            </>
          ) : (
            <>
              <UserRound
                aria-hidden="true"
                className={triggerStatus ? 'max-sm:hidden' : undefined}
              />
              {triggerStatus ? (
                <span className={cn(hasLogoutError && 'text-danger-soft-foreground')}>
                  {triggerStatus}
                </span>
              ) : (
                <span className="hidden max-w-28 truncate sm:inline" title={username}>
                  {username}
                </span>
              )}
              <ChevronDown aria-hidden="true" className="hidden sm:block" />
            </>
          )}
        </Button>
        <Dropdown.Popover placement="bottom end" className="max-w-[min(18rem,90vw)] min-w-44">
          <Dropdown.Menu aria-label={triggerLabel}>
            <Dropdown.Section>
              <Header>
                <span
                  className="text-foreground block max-w-48 truncate text-sm font-semibold"
                  title={username}
                >
                  {username}
                </span>
                {logoutError && (
                  <span
                    role="alert"
                    className="text-danger-soft-foreground block py-1 text-sm wrap-anywhere"
                  >
                    {logoutError}
                  </span>
                )}
              </Header>
              {showSiteEntry && (
                <Dropdown.Item id="site" href={siteHref} textValue="返回用户端">
                  <ArrowLeft aria-hidden />
                  返回用户端
                </Dropdown.Item>
              )}
              <Dropdown.Item
                id="password"
                href={passwordHref}
                textValue={passwordChangeRequired ? '请先修改密码' : '修改密码'}
              >
                <KeyRound aria-hidden />
                {passwordChangeRequired ? '请先修改密码' : '修改密码'}
              </Dropdown.Item>
              {showAdminEntry && role === 'ADMIN' && (
                <Dropdown.Item id="admin" href={adminHref} textValue="管理中心">
                  <LayoutDashboard aria-hidden />
                  管理中心
                </Dropdown.Item>
              )}
            </Dropdown.Section>
            <Dropdown.Item
              id="logout"
              textValue={hasLogoutError ? '重试退出' : '退出登录'}
              variant="danger"
              isDisabled={logoutState === 'pending'}
              onAction={onLogout}
            >
              <LogOut aria-hidden />
              {logoutState === 'pending' ? '退出中…' : hasLogoutError ? '重试退出' : '退出登录'}
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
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
  const router = useRouter();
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
          'text-muted ml-auto inline-flex size-8 shrink-0 items-center justify-center',
          className,
        )}
      >
        <Spinner aria-hidden size="sm" color="current" />
        <span className="sr-only">正在检查登录状态…</span>
      </span>
    );
  }

  if (session.isError) {
    return (
      <Button
        className={cn('ml-auto shrink-0', className)}
        isIconOnly={compact}
        variant="outline"
        aria-label="登录状态加载失败，重试"
        onPress={() => void session.refetch()}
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
          variant: 'outline',
          isIconOnly: compact,
          className: cn('ml-auto no-underline', !compact && 'max-sm:px-3', className),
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
      adminHref={router.buildLocation({ to: '/admin' }).href}
      logoutError={mutation.isError ? authErrorMessage(mutation.error) : null}
      logoutState={mutation.isPending ? 'pending' : mutation.isError ? 'error' : 'idle'}
      onLogout={() => mutation.mutate()}
      passwordChangeRequired={user.passwordChangeRequired}
      passwordHref={
        router.buildLocation({
          to: '/account/password',
          search: passwordChangeSearch(
            isPasswordChangePath(location.href) ? location.search.returnTo : location.href,
          ),
        }).href
      }
      role={user.role}
      showAdminEntry={showAdminEntry}
      showSiteEntry={showSiteEntry}
      siteHref={router.buildLocation({ to: '/' }).href}
      trigger={trigger}
      username={user.username}
    />
  );
}

export { AccountMenu, type AccountMenuProps, AccountMenuView, type AccountMenuViewProps };
