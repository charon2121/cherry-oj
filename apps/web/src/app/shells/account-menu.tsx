import {
  Avatar,
  Button,
  buttonVariants,
  Chip,
  cn,
  Dropdown,
  Label,
  Separator,
  Spinner,
} from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import {
  ArrowLeft,
  ChevronDown,
  CircleAlert,
  History,
  KeyRound,
  LayoutDashboard,
  LogIn,
  LogOut,
  RotateCcw,
} from 'lucide-react';

import { logout } from '@/features/auth/api/auth-api';
import { authKeys, sessionQueryOptions } from '@/features/auth/api/session-query';
import { authErrorMessage } from '@/features/auth/lib/auth-error-message';
import {
  isPasswordChangePath,
  passwordChangeSearch,
  safeReturnPath,
} from '@/features/auth/lib/safe-return-path';
import type { UserRole } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

type AccountMenuProps = Readonly<{
  className?: string;
  compact?: boolean;
  showAdminEntry?: boolean;
  showSiteEntry?: boolean;
}>;

type AccountMenuViewProps = Readonly<{
  adminHref: string;
  historyHref: string;
  compact?: boolean;
  className?: string;
  defaultOpen?: boolean;
  logoutError: string | null;
  logoutState: 'error' | 'idle' | 'pending';
  onLogout: () => void;
  passwordChangeRequired: boolean;
  passwordHref: string;
  role: UserRole;
  showAdminEntry?: boolean;
  showSiteEntry?: boolean;
  siteHref: string;
  username: string;
}>;

function AccountMenuView({
  adminHref,
  historyHref,
  compact = false,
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
  username,
}: AccountMenuViewProps) {
  const pending = logoutState === 'pending';
  const hasLogoutError = logoutState === 'error';
  const passwordLabel = passwordChangeRequired ? '请先修改密码' : '修改密码';
  const logoutLabel = pending ? '退出中…' : hasLogoutError ? '重试退出' : '退出登录';
  const initial = username.charAt(0).toUpperCase();
  const triggerLabel = [
    `账号菜单，${username}`,
    pending ? '正在退出' : null,
    passwordChangeRequired ? '需要修改密码' : null,
    hasLogoutError ? '上次退出失败' : null,
  ]
    .filter(Boolean)
    .join('，');

  return (
    <div className={cn('ml-auto min-w-0 shrink-0', className)}>
      <Dropdown defaultOpen={defaultOpen}>
        <Button
          variant="ghost"
          className={cn(
            'group max-w-full',
            !compact && 'gap-2 pr-2 pl-1 max-sm:pr-1',
            showSiteEntry && 'md:gap-1 md:pr-1',
          )}
          aria-label={triggerLabel}
          isIconOnly={compact}
        >
          <Avatar
            size="sm"
            variant="soft"
            color={hasLogoutError ? 'danger' : passwordChangeRequired ? 'warning' : 'accent'}
            aria-hidden="true"
          >
            <Avatar.Fallback>
              {pending ? (
                <Spinner size="sm" color="current" />
              ) : hasLogoutError ? (
                <CircleAlert className="size-4" />
              ) : passwordChangeRequired ? (
                <KeyRound className="size-4" />
              ) : (
                initial
              )}
            </Avatar.Fallback>
          </Avatar>
          <span
            className={cn(
              'hidden max-w-28 min-w-0 truncate',
              !compact && 'sm:inline',
              showSiteEntry && 'md:max-lg:hidden',
              hasLogoutError && 'text-danger-soft-foreground',
            )}
            title={username}
          >
            {pending
              ? '退出中…'
              : hasLogoutError
                ? '退出失败'
                : passwordChangeRequired
                  ? '需改密'
                  : username}
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              'text-muted hidden transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none',
              !compact && 'sm:block',
              showSiteEntry && 'md:hidden',
            )}
          />
        </Button>
        <Dropdown.Popover placement="bottom end" className="w-64 max-w-[calc(100svw-2rem)]">
          <div
            role="group"
            aria-label="当前账号"
            className="flex min-w-0 items-center gap-2.5 px-3 py-3"
          >
            <Avatar variant="soft" color="accent" aria-hidden="true">
              <Avatar.Fallback>{initial}</Avatar.Fallback>
            </Avatar>
            <span className="min-w-0 text-sm font-semibold wrap-anywhere">{username}</span>
            {role === 'ADMIN' && (
              <Chip size="sm" variant="soft" className="ml-auto shrink-0">
                管理员
              </Chip>
            )}
          </div>
          <Separator />
          <Dropdown.Menu aria-label={triggerLabel} className="p-1.5">
            {showSiteEntry && (
              <Dropdown.Item id="site" href={siteHref} textValue="返回用户端">
                <ArrowLeft className="text-muted size-4" aria-hidden />
                <Label>返回用户端</Label>
              </Dropdown.Item>
            )}
            {showAdminEntry && role === 'ADMIN' && (
              <Dropdown.Item id="admin" href={adminHref} textValue="管理中心">
                <LayoutDashboard className="text-muted size-4" aria-hidden />
                <Label>管理中心</Label>
              </Dropdown.Item>
            )}
            {!showSiteEntry && !passwordChangeRequired && (
              <Dropdown.Item id="submissions" href={historyHref} textValue="提交记录">
                <History className="text-muted size-4" aria-hidden />
                <Label>提交记录</Label>
              </Dropdown.Item>
            )}
            <Dropdown.Item id="password" href={passwordHref} textValue={passwordLabel}>
              <KeyRound className="text-muted size-4" aria-hidden />
              <Label>{passwordLabel}</Label>
            </Dropdown.Item>
            <Separator className="my-1" />
            <Dropdown.Item
              id="logout"
              textValue={logoutLabel}
              variant="danger"
              isDisabled={pending}
              shouldCloseOnSelect={false}
              onAction={onLogout}
            >
              {pending ? (
                <Spinner size="sm" color="current" aria-hidden />
              ) : (
                <LogOut className="text-danger-soft-foreground size-4" aria-hidden />
              )}
              <Label>{logoutLabel}</Label>
            </Dropdown.Item>
          </Dropdown.Menu>
          {logoutError && (
            <div
              role="alert"
              className="text-danger-soft-foreground px-3 pb-3 text-sm wrap-anywhere"
            >
              {logoutError}
            </div>
          )}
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
      compact={compact}
      {...(className === undefined ? {} : { className })}
      adminHref={router.buildLocation({ to: '/admin' }).href}
      historyHref={router.buildLocation({ to: '/submissions' }).href}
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
      username={user.username}
    />
  );
}

export { AccountMenu, type AccountMenuProps, AccountMenuView, type AccountMenuViewProps };
