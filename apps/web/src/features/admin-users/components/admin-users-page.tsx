import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, Copy, Ellipsis, KeyRound, Plus, UserCheck, UserRound, UserX } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
import { FormField } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Cluster } from '@/components/ui/layout';
import { ListPageTemplate } from '@/components/ui/page-templates';
import { CodeText, Text } from '@/components/ui/typography';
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
  'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_7.5rem_9rem_2.25rem]';

function roleLabel(role: UserAccountData['role']) {
  return role === 'ADMIN' ? '管理员' : '用户';
}

function TemporaryPasswordDialog({
  onClose,
  password,
}: {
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
          <DialogDescription>请通过安全渠道交给用户。关闭后无法再次查看。</DialogDescription>
        </DialogHeader>
        <CodeText className="text-foreground block wrap-anywhere select-all">{password}</CodeText>
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => {
              if (password === undefined) return;
              void navigator.clipboard
                .writeText(password)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? '已复制' : '复制'}
          </Button>
          <DialogClose render={<Button />}>我已保存，关闭</DialogClose>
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
      <DialogTrigger render={<Button size="sm" />}>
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
            <DialogClose render={<Button variant="secondary" />} disabled={creating}>
              取消
            </DialogClose>
            <Button type="submit" loading={creating} loadingLabel="正在创建…">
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
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <IconButton label={`${user.username} 的更多操作`} size="md" disabled={busy}>
            <Ellipsis aria-hidden="true" />
          </IconButton>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onReset}>
          <KeyRound aria-hidden="true" />
          重置密码
        </DropdownMenuItem>
        <DropdownMenuItem
          variant={user.status === 'ACTIVE' ? 'danger' : 'default'}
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
          : '恢复后该账号可重新登录；此前已失效的会话不会自动恢复。';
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
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="secondary" />} disabled={loading}>
            取消
          </DialogClose>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            loading={loading}
            onClick={onConfirm}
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
  const [temporaryPassword, setTemporaryPassword] = useState<string>();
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
      setTemporaryPassword(result.temporaryPassword);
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
    onSuccess: async (result) => {
      setPendingAction(undefined);
      setTemporaryPassword(result.temporaryPassword);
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

  const items = users.data?.items ?? [];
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

  const state = users.isPending ? (
    <AsyncState variant="loading" size="page" title="正在加载账号…" progressLabel="正在加载账号…">
      {null}
    </AsyncState>
  ) : users.isError ? (
    <AsyncState
      variant="error"
      size="page"
      title="账号列表加载失败"
      action={
        <Button variant="secondary" onClick={() => void users.refetch()}>
          重试
        </Button>
      }
    >
      {authErrorMessage(users.error)}
    </AsyncState>
  ) : items.length === 0 ? (
    <AsyncState variant="empty" size="page" title="还没有账号">
      {null}
    </AsyncState>
  ) : undefined;

  return (
    <ListPageTemplate
      title="账号"
      titleVisible
      width="column"
      className="sm:py-8"
      titleAction={
        <CreateUserDialog
          creating={create.isPending}
          onCreate={async (username) => {
            await create.mutateAsync({ username });
          }}
        />
      }
    >
      {actionError ? (
        <div className="mb-4">
          <ErrorNotice message={authErrorMessage(actionError)} />
        </div>
      ) : null}

      <TemporaryPasswordDialog
        password={temporaryPassword}
        onClose={() => setTemporaryPassword(undefined)}
      />
      <UserActionConfirmDialog
        action={pendingAction}
        loading={status.isPending || reset.isPending}
        onClose={() => setPendingAction(undefined)}
        onConfirm={confirmPendingAction}
      />

      {state ?? (
        <Card role="table" aria-label="账号" className="gap-0 p-0">
          <div
            role="row"
            className={`${columns} text-fg-muted text-cap min-h-11 font-medium max-lg:hidden`}
          >
            <span role="columnheader">用户名</span>
            <span role="columnheader">角色</span>
            <span role="columnheader">首次改密</span>
            <span role="columnheader" className="sr-only">
              操作
            </span>
          </div>
          {groups.map((group) => (
            <div role="rowgroup" key={group.key} className="min-w-0">
              <div
                role="row"
                className="bg-surface-subtle border-border-soft flex min-h-10 min-w-0 items-center gap-2 border-y px-4 sm:px-5"
              >
                <span role="cell" className="text-foreground font-heading text-sm">
                  {group.label}
                </span>
                <span aria-hidden="true" className="text-fg-muted text-cap tabular-nums">
                  {group.rows.length}
                </span>
              </div>
              <div className="divide-border-soft divide-y">
                {group.rows.map((user) => {
                  const isAdmin = user.role === 'ADMIN';
                  return (
                    <div
                      role="row"
                      key={user.id}
                      className={`${columns} hover:bg-surface-hover duration-fast min-h-14 py-2.5 transition-colors motion-reduce:transition-none`}
                    >
                      <span role="cell" className="flex min-w-0 items-center gap-3">
                        <span
                          className="bg-surface-subtle text-fg-muted rounded-item grid size-8 shrink-0 place-items-center"
                          aria-hidden="true"
                        >
                          <UserRound className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="text-foreground font-heading block text-sm wrap-anywhere">
                            {user.username}
                          </span>
                          <span className="text-fg-muted text-cap mt-0.5 flex flex-wrap items-center gap-1.5 lg:hidden">
                            <span>{roleLabel(user.role)}</span>
                            {user.passwordChangeRequired ? <span>· 待首次改密</span> : null}
                          </span>
                          <span className="sr-only">{group.label}</span>
                        </span>
                      </span>
                      <span role="cell" className="max-lg:hidden">
                        <Badge dot variant={isAdmin ? 'brand' : 'neutral'}>
                          {roleLabel(user.role)}
                        </Badge>
                      </span>
                      <span role="cell" className="max-lg:hidden">
                        {user.passwordChangeRequired ? (
                          <Badge dot variant="warning">
                            待首次改密
                          </Badge>
                        ) : null}
                      </span>
                      <span role="cell" className="flex justify-end">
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
        </Card>
      )}

      {users.data && users.data.pagination.totalPages > 1 ? (
        <nav aria-label="账号分页" className="pt-4">
          <Cluster gap={3} justify="between">
            <Text as="span" size="sm" tone="meta">
              第 {users.data.pagination.page} / {users.data.pagination.totalPages} 页
            </Text>
            <Cluster gap={2}>
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => void navigate({ to: '/admin/users', search: { page: page - 1 } })}
              >
                上一页
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= users.data.pagination.totalPages}
                onClick={() => void navigate({ to: '/admin/users', search: { page: page + 1 } })}
              >
                下一页
              </Button>
            </Cluster>
          </Cluster>
        </nav>
      ) : null}
    </ListPageTemplate>
  );
}
