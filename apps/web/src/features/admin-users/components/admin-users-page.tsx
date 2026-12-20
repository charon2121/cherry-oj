import {
  Avatar,
  Button,
  Chip,
  Dropdown,
  Form,
  Modal,
  Pagination,
  Skeleton,
  Spinner,
  Table,
  Typography,
  typographyVariants,
} from '@heroui/react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Ellipsis, KeyRound, Plus, UserCheck, UserX } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { CopyButton } from '@/components/copy-button';
import { FilterButtons } from '@/components/filter-buttons';
import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import { authKeys } from '@/features/auth/api/session-query';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { UsernameField } from '@/features/auth/components/username-field';
import { useAdminId } from '@/features/auth/lib/admin-id';
import { authErrorMessage } from '@/features/auth/lib/auth-error-message';
import type { UserAccountData } from '@/generated/api';
import type { CreateUserRequest } from '@/generated/api/types.gen';
import { ApiError } from '@/lib/api/api-client';

import {
  adminUserKeys,
  createUser,
  listUsers,
  resetUserPassword,
  updateUserStatus,
} from '../api/admin-users-api';

const PAGE_SIZE = 20;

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
  return (
    <Modal.Backdrop
      isOpen={password !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Container size="sm">
        <Modal.Dialog>
          <Modal.Header>
            <Modal.Heading>一次性临时密码</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <Typography type="body-sm">
              账号 <strong className="wrap-anywhere">{username}</strong>{' '}
              的临时密码仅显示一次。请通过安全渠道交给用户。关闭后无法再次查看。
            </Typography>
            <Typography.Code className="mt-3 block p-3 wrap-anywhere select-all">
              {password}
            </Typography.Code>
          </Modal.Body>
          <Modal.Footer>
            {password !== undefined && <CopyButton value={password} label="复制" />}
            <Button slot="close">我已保存，关闭</Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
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
    <Modal
      isOpen={open}
      onOpenChange={(next) => {
        if (creating) return;
        setOpen(next);
        if (!next) setError(undefined);
      }}
    >
      <Button>
        <Plus aria-hidden />
        新建账号
      </Button>
      <Modal.Backdrop isDismissable={!creating} isKeyboardDismissDisabled={creating}>
        <Modal.Container size="sm">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading>新建账号</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <Form
                id="create-user"
                className="grid gap-4"
                onSubmit={(event) => void submit(event)}
              >
                <UsernameField
                  purpose="create"
                  inputRef={usernameRef}
                  readOnly={creating}
                  error={usernameExists ? authErrorMessage(error) : undefined}
                  value={username}
                  onChange={(next) => {
                    setUsername(next);
                    if (usernameExists) setError(undefined);
                  }}
                />
                <ErrorNotice
                  message={
                    error !== undefined && !usernameExists ? authErrorMessage(error) : undefined
                  }
                />
              </Form>
            </Modal.Body>
            <Modal.Footer>
              <Button variant="tertiary" slot="close" isDisabled={creating}>
                取消
              </Button>
              <Button type="submit" form="create-user" isPending={creating}>
                {creating && <Spinner size="sm" color="current" aria-hidden />}
                {creating ? '正在创建…' : '创建账号'}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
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
  const active = user.status === 'ACTIVE';
  return (
    <Dropdown>
      <Button
        size="sm"
        isDisabled={busy}
        aria-label={`${user.username} 的更多操作`}
        variant="ghost"
        isIconOnly
      >
        <Ellipsis aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-40">
        <Dropdown.Menu aria-label={`${user.username} 的更多操作`}>
          <Dropdown.Item id="reset" textValue="重置密码" onAction={onReset}>
            <KeyRound aria-hidden />
            重置密码
          </Dropdown.Item>
          <Dropdown.Item
            id="toggle"
            textValue={active ? '停用' : '恢复'}
            variant={active ? 'danger' : 'default'}
            onAction={onToggleStatus}
          >
            {active ? <UserX aria-hidden /> : <UserCheck aria-hidden />}
            {active ? '停用' : '恢复'}
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

type PendingUserAction =
  | Readonly<{ kind: 'status'; user: UserAccountData; nextStatus: 'ACTIVE' | 'DISABLED' }>
  | Readonly<{ kind: 'reset'; user: UserAccountData }>;

function UserActionConfirmDialog({
  action,
  error,
  onRefresh,
  loading,
  onClose,
  onConfirm,
}: {
  action: PendingUserAction | undefined;
  error: unknown;
  onRefresh: () => void;
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const conflict = error instanceof ApiError && error.code === 'USER_VERSION_CONFLICT';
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
    <Modal.Backdrop
      isOpen={action !== undefined}
      isDismissable={!loading}
      isKeyboardDismissDisabled={loading}
      onOpenChange={(open) => {
        if (!open && !loading) onClose();
      }}
    >
      <Modal.Container size="sm">
        <Modal.Dialog>
          <Modal.Header>
            <Modal.Heading className="wrap-anywhere">{title}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <Typography type="body-sm">{description}</Typography>
            <ErrorNotice
              message={
                conflict
                  ? '账号已变化，请刷新列表后重新确认。'
                  : error
                    ? authErrorMessage(error)
                    : undefined
              }
            />
          </Modal.Body>
          <Modal.Footer>
            <Button variant="tertiary" slot="close" isDisabled={loading}>
              取消
            </Button>
            {conflict ? (
              <Button onPress={onRefresh}>刷新列表</Button>
            ) : (
              <Button
                variant={destructive ? 'danger' : 'primary'}
                isPending={loading}
                onPress={onConfirm}
              >
                {loading && <Spinner size="sm" color="current" aria-hidden />}
                {confirmLabel}
              </Button>
            )}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

export function AdminUsersPage({ page }: { page: number }) {
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);
  const changePage = (next: number) => {
    heading.current?.focus();
    void navigate({ to: '/admin/users', search: { page: next } });
  };
  const expectedUserId = useAdminId();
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
    mutationFn: (request: CreateUserRequest) => createUser(expectedUserId, request),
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
    }) =>
      updateUserStatus(expectedUserId, user.id, {
        status: nextStatus,
        rowVersion: user.rowVersion,
      }),
    onSuccess: async () => {
      setPendingAction(undefined);
      await refresh();
    },
  });
  const passwordReset = useMutation({
    mutationFn: (user: UserAccountData) =>
      resetUserPassword(expectedUserId, user.id, { rowVersion: user.rowVersion }),
    onSuccess: async (result, user) => {
      setPendingAction(undefined);
      setCredential({ username: user.username, password: result.temporaryPassword });
      await refresh();
    },
  });
  const actionError = status.error ?? passwordReset.error;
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
      passwordReset.mutate(pendingAction.user);
      return;
    }
    status.mutate({ user: pendingAction.user, nextStatus: pendingAction.nextStatus });
  };

  const closeAction = () => {
    setPendingAction(undefined);
    status.reset();
    passwordReset.reset();
  };
  const updating = users.isPlaceholderData;
  const state =
    users.isPending || (updating && items.length === 0) ? (
      <div role="status" className="divide-separator divide-y">
        <span className="sr-only">正在加载账号…</span>
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="flex items-center gap-3 py-4" aria-hidden>
            <Skeleton className="size-9 rounded-full" />
            <Skeleton className="h-4 w-1/3 rounded-lg" />
            <Skeleton className="ml-auto h-6 w-20 rounded-lg" />
          </div>
        ))}
      </div>
    ) : users.isError ? (
      <RequestState
        variant="error"
        live="assertive"
        size="page"
        title="账号列表加载失败"
        action={
          <Button variant="outline" onPress={() => void users.refetch()} size="lg">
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
    <div className="@container grid grid-cols-[minmax(0,1fr)] gap-5 py-6 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 self-stretch">
          <h1 ref={heading} tabIndex={-1} className={typographyVariants({ type: 'h3' }).base()}>
            账号
          </h1>
          <span role="status" className="text-muted text-sm tabular-nums empty:hidden">
            {updating
              ? `正在加载第 ${page} 页…`
              : users.isSuccess
                ? `共 ${users.data.pagination.totalElements} 个账号`
                : undefined}
          </span>
        </div>
        <CreateUserDialog
          creating={create.isPending}
          onCreate={async (username) => {
            await create.mutateAsync({ username });
          }}
        />
      </header>
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 @xl:flex-nowrap @xl:gap-3">
          <SearchInput
            aria-label="查找本页用户名"
            placeholder="查找本页用户名"
            containerClassName="w-full @xl:max-w-96 @xl:flex-1"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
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

        <TemporaryPasswordDialog
          password={credential?.password}
          username={credential?.username}
          onClose={() => setCredential(undefined)}
        />
        <UserActionConfirmDialog
          action={pendingAction}
          loading={status.isPending || passwordReset.isPending}
          error={actionError}
          onClose={closeAction}
          onRefresh={() => {
            closeAction();
            void refresh();
          }}
          onConfirm={confirmPendingAction}
        />

        {state ??
          (items.length === 0 ? (
            <RequestState
              variant="empty"
              live="polite"
              title="本页没有符合条件的账号"
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onPress={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                >
                  清除筛选
                </Button>
              }
            >
              {null}
            </RequestState>
          ) : (
            <div
              inert={updating}
              aria-hidden={updating || undefined}
              className="min-w-0 transition-opacity duration-150 aria-hidden:opacity-60 motion-reduce:transition-none"
            >
              <Table>
                <Table.ScrollContainer>
                  <Table.Content
                    className="w-full text-left lg:table-fixed [&_td]:whitespace-normal [&_th]:py-2.5 [&_th]:text-sm [&_th]:font-medium"
                    aria-label="账号"
                    aria-busy={users.isFetching}
                  >
                    <Table.Header>
                      <Table.Column isRowHeader>用户名</Table.Column>
                      <Table.Column className="hidden w-1/5 lg:table-cell">角色</Table.Column>
                      <Table.Column className="hidden w-1/4 lg:table-cell">首次改密</Table.Column>
                      <Table.Column className="w-16 text-end lg:w-20">操作</Table.Column>
                    </Table.Header>
                    <Table.Body>
                      {groups.flatMap((group) => [
                        <Table.Row
                          key={group.key}
                          id={group.key}
                          aria-label={group.label}
                          textValue={group.label}
                        >
                          <Table.Cell
                            colSpan={4}
                            className="bg-surface text-muted py-2 font-medium"
                          >
                            {group.label}
                            <span aria-hidden className="text-muted ml-2 font-normal tabular-nums">
                              {group.rows.length}
                            </span>
                          </Table.Cell>
                        </Table.Row>,
                        ...group.rows.map((user) => (
                          <Table.Row key={user.id} id={user.id} textValue={user.username}>
                            <Table.Cell className="h-15">
                              <div className="flex min-w-0 items-center gap-3">
                                <Avatar
                                  size="sm"
                                  variant="soft"
                                  color={user.role === 'ADMIN' ? 'accent' : 'default'}
                                  className="shrink-0"
                                  aria-hidden
                                >
                                  <Avatar.Fallback>
                                    {user.username[0]?.toUpperCase()}
                                  </Avatar.Fallback>
                                </Avatar>
                                <span className="min-w-0">
                                  <span className="text-foreground block font-medium wrap-anywhere">
                                    {user.username}
                                  </span>
                                  <span className="text-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs lg:hidden">
                                    {roleLabel(user.role)}
                                    {user.passwordChangeRequired && (
                                      <Chip variant="soft" color="warning" size="sm">
                                        待首次改密
                                      </Chip>
                                    )}
                                  </span>
                                  <span className="sr-only">{group.label}</span>
                                </span>
                              </div>
                            </Table.Cell>
                            <Table.Cell className="hidden lg:table-cell">
                              {user.role === 'ADMIN' ? (
                                <Chip variant="soft" color="accent">
                                  {roleLabel(user.role)}
                                </Chip>
                              ) : (
                                <span className="text-muted">{roleLabel(user.role)}</span>
                              )}
                            </Table.Cell>
                            <Table.Cell className="hidden lg:table-cell">
                              {user.passwordChangeRequired ? (
                                <Chip variant="soft" color="warning">
                                  待首次改密
                                </Chip>
                              ) : (
                                <span className="text-muted">无需改密</span>
                              )}
                            </Table.Cell>
                            <Table.Cell>
                              {user.role !== 'ADMIN' && (
                                <div className="flex justify-end">
                                  <UserRowActions
                                    user={user}
                                    busy={updating || status.isPending || passwordReset.isPending}
                                    onReset={() => resetPassword(user)}
                                    onToggleStatus={() => toggleStatus(user)}
                                  />
                                </div>
                              )}
                            </Table.Cell>
                          </Table.Row>
                        )),
                      ])}
                    </Table.Body>
                  </Table.Content>
                </Table.ScrollContainer>
              </Table>
            </div>
          ))}

        {users.isSuccess && users.data.pagination.totalPages > 1 ? (
          <Pagination aria-label="账号分页" className="flex-wrap justify-between gap-2">
            <Pagination.Summary>
              {updating
                ? '更新中…'
                : `第 ${users.data.pagination.page} / ${users.data.pagination.totalPages} 页`}
            </Pagination.Summary>
            <Pagination.Content>
              <Pagination.Item>
                <Pagination.Previous
                  isDisabled={updating || page <= 1}
                  onPress={() => changePage(page - 1)}
                >
                  <Pagination.PreviousIcon />
                  上一页
                </Pagination.Previous>
              </Pagination.Item>
              <Pagination.Item>
                <Pagination.Next
                  isDisabled={updating || page >= users.data.pagination.totalPages}
                  onPress={() => changePage(page + 1)}
                >
                  下一页
                  <Pagination.NextIcon />
                </Pagination.Next>
              </Pagination.Item>
            </Pagination.Content>
          </Pagination>
        ) : null}
      </div>
    </div>
  );
}
