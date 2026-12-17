import {
  Button,
  Chip,
  Description,
  Dropdown,
  FieldError,
  Form,
  Input,
  Label,
  Modal,
  Pagination,
  Skeleton,
  Spinner,
  Table,
  TextField,
  Typography,
} from '@heroui/react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, Copy, Ellipsis, KeyRound, Plus, UserCheck, UserRound, UserX } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { FilterButtons } from '@/components/filter-buttons';
import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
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
    <Modal.Backdrop
      isOpen={password !== undefined}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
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
            <Button
              variant="outline"
              onPress={() => {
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
                <TextField
                  // eslint-disable-next-line jsx-a11y/no-autofocus -- 管理员主动打开新建账号，直接输入用户名。
                  autoFocus
                  name="username"
                  autoComplete="off"
                  isRequired
                  isInvalid={usernameExists}
                  isReadOnly={creating}
                  fullWidth
                  minLength={3}
                  maxLength={64}
                  pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,63}"
                  value={username}
                  onChange={(next) => {
                    setUsername(next);
                    if (usernameExists) setError(undefined);
                  }}
                >
                  <Label>用户名</Label>
                  <Input ref={usernameRef} />
                  <Description>3–64 位，以字母或数字开头，可用点、下划线和连字符。</Description>
                  <FieldError>
                    {usernameExists ? (
                      <span role="alert">{authErrorMessage(error)}</span>
                    ) : undefined}
                  </FieldError>
                </TextField>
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
  return (
    <>
      <div className="hidden items-center gap-2 lg:flex">
        <Button
          variant="outline"
          aria-label={`重置 ${user.username} 的密码`}
          size="sm"
          isDisabled={busy}
          onPress={onReset}
        >
          重置密码
        </Button>
        <Button
          variant="ghost"
          aria-label={`${user.status === 'ACTIVE' ? '停用' : '恢复'}账号 ${user.username}`}
          size="sm"
          isDisabled={busy}
          onPress={onToggleStatus}
        >
          {user.status === 'ACTIVE' ? '停用' : '恢复'}
        </Button>
      </div>
      <Dropdown>
        <Button
          className="lg:hidden"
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
              textValue={user.status === 'ACTIVE' ? '停用' : '恢复'}
              variant={user.status === 'ACTIVE' ? 'danger' : 'default'}
              onAction={onToggleStatus}
            >
              {user.status === 'ACTIVE' ? <UserX aria-hidden /> : <UserCheck aria-hidden />}
              {user.status === 'ACTIVE' ? '停用' : '恢复'}
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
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
          </Modal.Body>
          <Modal.Footer>
            <Button variant="tertiary" slot="close" isDisabled={loading}>
              取消
            </Button>
            <Button
              variant={destructive ? 'danger' : 'primary'}
              isPending={loading}
              onPress={onConfirm}
            >
              {loading && <Spinner size="sm" color="current" aria-hidden />}
              {confirmLabel}
            </Button>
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
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 py-6 sm:py-8">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Typography
            type="h3"
            className="wrap-anywhere"
            render={({ children, ...props }) => (
              <h1 {...props} ref={heading} tabIndex={-1}>
                {children}
              </h1>
            )}
          >
            账号
          </Typography>
          <Typography
            type="body-sm"
            color="muted"
            role="status"
            className="mt-1 min-h-6 tabular-nums"
          >
            {updating
              ? `正在加载第 ${page} 页…`
              : users.isSuccess
                ? `共 ${users.data.pagination.totalElements} 个账号 · 第 ${page} 页`
                : undefined}
          </Typography>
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
                className="text-muted [&_strong]:text-foreground grid justify-items-center gap-2 border-b px-4 py-12 text-center text-sm [&_svg]:size-6"
                role="status"
              >
                本页没有符合条件的账号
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
              </div>
            ) : (
              <div
                inert={updating}
                aria-hidden={updating || undefined}
                className="min-w-0 transition-opacity duration-150 aria-hidden:opacity-60 motion-reduce:transition-none"
              >
                <Table>
                  <Table.ScrollContainer>
                    <Table.Content aria-label="账号" aria-busy={users.isFetching}>
                      <Table.Header>
                        <Table.Column isRowHeader>用户名</Table.Column>
                        <Table.Column className="hidden w-28 lg:table-cell">角色</Table.Column>
                        <Table.Column className="hidden w-32 lg:table-cell">首次改密</Table.Column>
                        <Table.Column className="w-16 text-end lg:w-52">操作</Table.Column>
                      </Table.Header>
                      <Table.Body>
                        {groups.flatMap((group) => [
                          <Table.Row
                            key={group.key}
                            id={group.key}
                            aria-label={group.label}
                            textValue={group.label}
                          >
                            <Table.Cell colSpan={4} className="bg-fill py-2 font-semibold">
                              {group.label}
                              <span
                                aria-hidden
                                className="text-muted ml-2 font-normal tabular-nums"
                              >
                                {group.rows.length}
                              </span>
                            </Table.Cell>
                          </Table.Row>,
                          ...group.rows.map((user) => (
                            <Table.Row key={user.id} id={user.id} textValue={user.username}>
                              <Table.Cell>
                                <div className="flex min-w-0 items-center gap-3">
                                  <span
                                    className="bg-fill text-muted grid size-8 shrink-0 place-items-center rounded-md"
                                    aria-hidden
                                  >
                                    <UserRound className="size-4" />
                                  </span>
                                  <span className="min-w-0">
                                    <span className="text-foreground block font-semibold wrap-anywhere">
                                      {user.username}
                                    </span>
                                    <span className="text-muted mt-0.5 block text-xs lg:hidden">
                                      {roleLabel(user.role)}
                                      {user.passwordChangeRequired && ' · 待首次改密'}
                                    </span>
                                    <span className="sr-only">{group.label}</span>
                                  </span>
                                </div>
                              </Table.Cell>
                              <Table.Cell className="hidden lg:table-cell">
                                <Chip
                                  variant="soft"
                                  color={user.role === 'ADMIN' ? 'accent' : 'default'}
                                >
                                  {roleLabel(user.role)}
                                </Chip>
                              </Table.Cell>
                              <Table.Cell className="hidden lg:table-cell">
                                {user.passwordChangeRequired ? (
                                  <Chip variant="soft" color="warning">
                                    待首次改密
                                  </Chip>
                                ) : (
                                  <span className="text-muted text-xs">无需改密</span>
                                )}
                              </Table.Cell>
                              <Table.Cell>
                                {user.role !== 'ADMIN' && (
                                  <div className="flex justify-end">
                                    <UserRowActions
                                      user={user}
                                      busy={updating || status.isPending || reset.isPending}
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
        </div>

        {users.isSuccess && users.data.pagination.totalPages > 1 ? (
          <Pagination aria-label="账号分页" className="flex-wrap justify-between gap-2 pt-4">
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
