import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, Copy, Ellipsis, KeyRound, Plus, UserCheck, UserRound, UserX } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { FilterButtons } from '@/components/filter-buttons';
import { FormField } from '@/components/form-field';
import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { authKeys } from '@/features/auth/api/session-query';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { authErrorMessage } from '@/features/auth/lib/auth-error-message';
import type { UserAccountData } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

import {
  adminUserKeys,
  createUser,
  listUsers,
  resetUserPassword,
  updateUserStatus,
} from '../api/admin-users-api';

const PAGE_SIZE = 20;

const columns =
  'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_7.5rem_9rem_11rem]';

function roleLabel(role: UserAccountData['role']) {
  return role === 'ADMIN' ? '管理员' : '用户';
}

function TemporaryPasswordDialog({
  onClose,
  password,
  username,
}: {
  username: string | undefined;
  onClose: () => void;
  password: string | undefined;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      open={password !== undefined}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>一次性临时密码</DialogTitle>
          <DialogDescription>
            账号 <strong className="wrap-anywhere">{username}</strong>{' '}
            的临时密码仅显示一次。请通过安全渠道交给用户。关闭后无法再次查看。
          </DialogDescription>
        </DialogHeader>
        <code className="text-foreground block font-mono text-xs wrap-anywhere select-all">
          {password}
        </code>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              if (password === undefined) return;
              void navigator.clipboard
                .writeText(password)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
            size="lg"
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? '已复制' : '复制'}
          </Button>
          <DialogClose render={<Button size="lg" />}>我已保存，关闭</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateUserDialog({
  creating,
  onCreate,
}: {
  creating: boolean;
  onCreate: (username: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [error, setError] = useState<unknown>();
  const usernameRef = useRef<HTMLInputElement>(null);
  const usernameExists = error instanceof ApiError && error.code === 'USERNAME_ALREADY_EXISTS';
  useEffect(() => {
    if (usernameExists) usernameRef.current?.focus();
  }, [usernameExists]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (creating) return;
    setError(undefined);
    try {
      await onCreate(username);
      setUsername('');
      setOpen(false);
    } catch (cause) {
      setError(cause);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (creating) return;
        setOpen(next);
        if (!next) setError(undefined);
      }}
    >
      <DialogTrigger render={<Button />}>
        <Plus aria-hidden="true" />
        新建账号
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新建账号</DialogTitle>
        </DialogHeader>
        <form className="grid gap-5" onSubmit={(event) => void submit(event)}>
          <FormField
            label="用户名"
            required
            description="3–64 位，以字母或数字开头，可用点、下划线和连字符。"
            error={usernameExists ? authErrorMessage(error) : undefined}
          >
            <Input
              ref={usernameRef}
              minLength={3}
              maxLength={64}
              pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,63}"
              value={username}
              autoComplete="off"
              onChange={(event) => {
                setUsername(event.target.value);
                if (usernameExists) setError(undefined);
              }}
            />
          </FormField>
          <ErrorNotice
            message={error !== undefined && !usernameExists ? authErrorMessage(error) : undefined}
          />
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="lg" />} disabled={creating}>
              取消
            </DialogClose>
            <Button type="submit" loading={creating} loadingLabel="正在创建…" size="lg">
              创建账号
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UserRowActions({
  busy,
  onReset,
  onToggleStatus,
  user,
}: {
  busy: boolean;
  onReset: () => void;
  onToggleStatus: () => void;
  user: UserAccountData;
}) {
  return (
    <>
      <div className="hidden items-center gap-2 lg:flex">
        <Button
          variant="outline"
          aria-label={`重置 ${user.username} 的密码`}
          disabled={busy}
          onClick={onReset}
        >
          重置密码
        </Button>
        <Button
          variant="ghost"
          aria-label={`${user.status === 'ACTIVE' ? '停用' : '恢复'}账号 ${user.username}`}
          disabled={busy}
          onClick={onToggleStatus}
        >
          {user.status === 'ACTIVE' ? '停用' : '恢复'}
        </Button>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              className="lg:hidden"
              disabled={busy}
              aria-label={`${user.username} 的更多操作`}
              title={`${user.username} 的更多操作`}
              variant="ghost"
              size="icon-lg"
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-auto max-w-(--available-width) min-w-44">
          <DropdownMenuItem onClick={onReset}>
            <KeyRound aria-hidden="true" />
            重置密码
          </DropdownMenuItem>
          <DropdownMenuItem
            variant={user.status === 'ACTIVE' ? 'destructive' : 'default'}
            onClick={onToggleStatus}
          >
            {user.status === 'ACTIVE' ? (
              <UserX aria-hidden="true" />
            ) : (
              <UserCheck aria-hidden="true" />
            )}
            {user.status === 'ACTIVE' ? '停用' : '恢复'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

type PendingUserAction =
  | Readonly<{ kind: 'status'; user: UserAccountData; nextStatus: 'ACTIVE' | 'DISABLED' }>
  | Readonly<{ kind: 'reset'; user: UserAccountData }>;

function UserActionConfirmDialog({
  action,
  loading,
  onClose,
  onConfirm,
}: {
  action: PendingUserAction | undefined;
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const isDisable = action?.kind === 'status' && action.nextStatus === 'DISABLED';
  const isReset = action?.kind === 'reset';
  const destructive = isDisable || isReset;
  const title =
    action === undefined
      ? ''
      : action.kind === 'reset'
        ? `重置 ${action.user.username} 的密码`
        : isDisable
          ? `停用账号 ${action.user.username}`
          : `恢复账号 ${action.user.username}`;
  const description =
    action === undefined
      ? ''
      : action.kind === 'reset'
        ? '将生成新的一次性临时密码，并立即结束该账号的全部已登录会话。'
        : isDisable
          ? '停用后该账号将无法登录，并立即结束其全部已登录会话。'
          : '恢复后该账号可重新登录。此前已失效的会话不会自动恢复。';
  const confirmLabel =
    action === undefined
      ? '确认'
      : action.kind === 'reset'
        ? '确认重置'
        : isDisable
          ? '确认停用'
          : '确认恢复';

  return (
    <Dialog open={action !== undefined} onOpenChange={(open) => !open && !loading && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="lg" />} disabled={loading}>
            取消
          </DialogClose>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            loading={loading}
            onClick={onConfirm}
            size="lg"
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AdminUsersPage({ page }: { page: number }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [credential, setCredential] = useState<{ username: string; password: string }>();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'disabled' | 'pending'>('all');
  const [pendingAction, setPendingAction] = useState<PendingUserAction>();
  const users = useQuery({
    queryKey: adminUserKeys.list(page, PAGE_SIZE),
    queryFn: ({ signal }) => listUsers(page, PAGE_SIZE, signal),
    placeholderData: keepPreviousData,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: adminUserKeys.all });
  const create = useMutation({
    mutationFn: createUser,
    onSuccess: async (result) => {
      setCredential({ username: result.user.username, password: result.temporaryPassword });
      await refresh();
    },
  });
  const status = useMutation({
    mutationFn: ({
      user,
      nextStatus,
    }: {
      user: UserAccountData;
      nextStatus: 'ACTIVE' | 'DISABLED';
    }) => updateUserStatus(user.id, { status: nextStatus, rowVersion: user.rowVersion }),
    onSuccess: async () => {
      setPendingAction(undefined);
      await refresh();
    },
    onError: () => setPendingAction(undefined),
  });
  const reset = useMutation({
    mutationFn: (user: UserAccountData) =>
      resetUserPassword(user.id, { rowVersion: user.rowVersion }),
    onSuccess: async (result, user) => {
      setPendingAction(undefined);
      setCredential({ username: user.username, password: result.temporaryPassword });
      await refresh();
    },
    onError: () => setPendingAction(undefined),
  });
  const actionError = status.error ?? reset.error;
  const unauthenticated = [users.error, create.error, actionError].some(
    (error) => error instanceof ApiError && error.status === 401,
  );
  useEffect(() => {
    if (!unauthenticated) return;
    queryClient.setQueryData(authKeys.session(), { authenticated: false });
    void navigate({ to: '/login', search: { returnTo: `/admin/users?page=${page}` } });
  }, [navigate, page, queryClient, unauthenticated]);

  const all = users.data?.items ?? [];
  const items = all.filter(
    (user) =>
      user.username.toLowerCase().includes(query.trim().toLowerCase()) &&
      (filter === 'all' ||
        (filter === 'pending'
          ? user.passwordChangeRequired
          : user.status.toLowerCase() === filter)),
  );
  const groups = [
    { key: 'active', label: '正常', rows: items.filter((user) => user.status === 'ACTIVE') },
    { key: 'disabled', label: '已停用', rows: items.filter((user) => user.status === 'DISABLED') },
  ].filter((group) => group.rows.length > 0);

  const toggleStatus = (user: UserAccountData) => {
    setPendingAction({
      kind: 'status',
      user,
      nextStatus: user.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
    });
  };
  const resetPassword = (user: UserAccountData) => {
    setPendingAction({ kind: 'reset', user });
  };
  const confirmPendingAction = () => {
    if (pendingAction === undefined) return;
    if (pendingAction.kind === 'reset') {
      reset.mutate(pendingAction.user);
      return;
    }
    status.mutate({ user: pendingAction.user, nextStatus: pendingAction.nextStatus });
  };

  const state =
    users.isPending || users.isPlaceholderData ? (
      <RequestState
        variant="loading"
        size="page"
        title="正在加载账号…"
        progressLabel="正在加载账号…"
      >
        {null}
      </RequestState>
    ) : users.isError ? (
      <RequestState
        variant="error"
        size="page"
        title="账号列表加载失败"
        action={
          <Button variant="outline" onClick={() => void users.refetch()} size="lg">
            重试
          </Button>
        }
      >
        {authErrorMessage(users.error)}
      </RequestState>
    ) : all.length === 0 ? (
      <RequestState variant="empty" size="page" title="还没有账号">
        {null}
      </RequestState>
    ) : undefined;

  return (
    <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">账号</h1>
          <div className="text-muted-foreground mt-1 text-sm">
            {users.isSuccess && !users.isPlaceholderData
              ? `共 ${users.data.pagination.totalElements} 个账号 · 第 ${page} 页`
              : undefined}
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CreateUserDialog
            creating={create.isPending}
            onCreate={async (username) => {
              await create.mutateAsync({ username });
            }}
          />
        </div>
      </header>
      <div className="min-w-0">
        <div className="min-w-0">
          <div className="list-toolbar">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span>筛选本页</span>
              <FilterButtons
                label="本页账号筛选"
                value={filter}
                onChange={(value) => setFilter(value)}
                options={[
                  { value: 'all', label: '全部' },
                  { value: 'active', label: '正常' },
                  { value: 'disabled', label: '已停用' },
                  { value: 'pending', label: '待改密' },
                ]}
              />
            </div>
            <SearchInput
              aria-label="查找本页用户名"
              placeholder="查找本页用户名"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {actionError ? (
            <div className="mb-4">
              <ErrorNotice message={authErrorMessage(actionError)} />
            </div>
          ) : null}

          <TemporaryPasswordDialog
            password={credential?.password}
            username={credential?.username}
            onClose={() => setCredential(undefined)}
          />
          <UserActionConfirmDialog
            action={pendingAction}
            loading={status.isPending || reset.isPending}
            onClose={() => setPendingAction(undefined)}
            onConfirm={confirmPendingAction}
          />

          {state ??
            (items.length === 0 ? (
              <div
                className="text-muted-foreground [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6"
                role="status"
              >
                本页没有符合条件的账号
                <Button
                  variant="link"
                  type="button"
                  className="h-auto gap-1 p-0 text-xs"
                  onClick={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                >
                  清除筛选
                </Button>
              </div>
            ) : (
              <div role="table" aria-label="账号">
                <div
                  role="row"
                  className={`${columns} text-muted-foreground min-h-11 text-xs font-medium max-lg:hidden`}
                >
                  <span role="columnheader">用户名</span>
                  <span role="columnheader">角色</span>
                  <span role="columnheader">首次改密</span>
                  <span role="columnheader" className="text-right">
                    操作
                  </span>
                </div>
                {groups.map((group) => (
                  <div role="rowgroup" key={group.key} className="min-w-0">
                    <div
                      role="row"
                      className="bg-muted border-border flex min-h-10 min-w-0 items-center gap-2 border-y px-4 sm:px-5"
                    >
                      <span role="cell" className="text-foreground text-sm font-semibold">
                        {group.label}
                      </span>
                      <span
                        aria-hidden="true"
                        className="text-muted-foreground text-xs tabular-nums"
                      >
                        {group.rows.length}
                      </span>
                    </div>
                    <div className="divide-border divide-y">
                      {group.rows.map((user) => {
                        const isAdmin = user.role === 'ADMIN';
                        return (
                          <div
                            role="row"
                            key={user.id}
                            className={`${columns} hover:bg-accent min-h-14 py-2.5 transition-colors duration-150 motion-reduce:transition-none`}
                          >
                            <span role="cell" className="flex min-w-0 items-center gap-3">
                              <span
                                className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-md"
                                aria-hidden="true"
                              >
                                <UserRound className="size-4" />
                              </span>
                              <span className="min-w-0">
                                <span className="text-foreground block text-sm font-semibold wrap-anywhere">
                                  {user.username}
                                </span>
                                <span className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-1.5 text-xs lg:hidden">
                                  <span>{roleLabel(user.role)}</span>
                                  {user.passwordChangeRequired ? <span>· 待首次改密</span> : null}
                                </span>
                                <span className="sr-only">{group.label}</span>
                              </span>
                            </span>
                            <span role="cell" className="max-lg:hidden">
                              <Badge variant={isAdmin ? 'default' : 'secondary'}>
                                <span
                                  aria-hidden
                                  className="size-1.5 shrink-0 rounded-full bg-current"
                                />
                                {roleLabel(user.role)}
                              </Badge>
                            </span>
                            <span role="cell" className="max-lg:hidden">
                              {user.passwordChangeRequired ? (
                                <Badge variant="warning">
                                  <span
                                    aria-hidden
                                    className="size-1.5 shrink-0 rounded-full bg-current"
                                  />
                                  待首次改密
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground text-xs">无需改密</span>
                              )}
                            </span>
                            <span role="cell" className="flex items-center justify-end gap-1">
                              {isAdmin ? null : (
                                <UserRowActions
                                  user={user}
                                  busy={status.isPending || reset.isPending}
                                  onReset={() => resetPassword(user)}
                                  onToggleStatus={() => toggleStatus(user)}
                                />
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ))}
        </div>

        {users.data && users.data.pagination.totalPages > 1 ? (
          <nav aria-label="账号分页" className="pt-4">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground min-w-0 text-sm">
                第 {users.data.pagination.page} / {users.data.pagination.totalPages} 页
              </span>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => void navigate({ to: '/admin/users', search: { page: page - 1 } })}
                >
                  上一页
                </Button>
                <Button
                  variant="outline"
                  disabled={page >= users.data.pagination.totalPages}
                  onClick={() => void navigate({ to: '/admin/users', search: { page: page + 1 } })}
                >
                  下一页
                </Button>
              </div>
            </div>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
