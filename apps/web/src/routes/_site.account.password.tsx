import { Button, Card, Form, Spinner, Typography } from '@heroui/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { changePassword } from '@/features/auth/api/auth-api';
import { authKeys } from '@/features/auth/api/session-query';
import { ErrorNotice } from '@/features/auth/components/error-notice';
import { PasswordField } from '@/features/auth/components/password-field';
import { authErrorMessage } from '@/features/auth/lib/auth-error-message';
import { requireUser } from '@/features/auth/lib/route-guards';
import { passwordChangeHref, passwordChangeSearch } from '@/features/auth/lib/safe-return-path';
import { ApiError } from '@/lib/api/api-client';

export const Route = createFileRoute('/_site/account/password')({
  validateSearch: (search: Record<string, unknown>) => passwordChangeSearch(search.returnTo),
  beforeLoad: ({ context, location }) => requireUser(context.queryClient, location.href),
  component: ChangePasswordPage,
});

function ChangePasswordPage() {
  const { returnTo = '/' } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentPasswordRef = useRef<HTMLInputElement>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const mismatch = confirmation.length > 0 && confirmation !== newPassword;
  const mutation = useMutation({
    mutationFn: changePassword,
    onSuccess: async () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmation('');
      queryClient.setQueryData(authKeys.session(), { authenticated: false });
      await navigate({ to: '/login', search: { returnTo } });
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      if (error.code === 'AUTHENTICATION_FAILED') setCurrentPassword('');
      if (error.code === 'UNAUTHENTICATED') {
        queryClient.setQueryData(authKeys.session(), { authenticated: false });
        void navigate({ to: '/login', search: { returnTo: passwordChangeHref(returnTo) } });
      }
    },
  });
  const invalidCurrentPassword =
    mutation.error instanceof ApiError && mutation.error.code === 'AUTHENTICATION_FAILED';
  useEffect(() => {
    if (invalidCurrentPassword) currentPasswordRef.current?.focus();
  }, [invalidCurrentPassword]);

  return (
    <div className="mx-auto flex min-h-[75dvh] w-full max-w-md flex-col justify-center px-4 py-10">
      <Card className="gap-6 p-5 sm:p-6">
        <Card.Header className="gap-4">
          <img src="/brand-mark.svg" alt="" className="size-8" />
          <div className="space-y-1.5">
            <Typography
              type="h3"
              render={({ children, ...props }) => <h1 {...props}>{children}</h1>}
            >
              修改登录密码
            </Typography>
            <Typography type="body-sm" color="muted" className="min-w-0">
              设置新密码后将自动退出当前及所有已登录会话，请使用新密码重新登录。
            </Typography>
          </div>
        </Card.Header>
        <Card.Content className="min-w-0">
          <ErrorNotice
            message={
              mutation.isError && !invalidCurrentPassword
                ? authErrorMessage(mutation.error)
                : undefined
            }
          />
          <Form
            onSubmit={(event) => {
              event.preventDefault();
              if (!mismatch && !mutation.isPending)
                mutation.mutate({ currentPassword, newPassword });
            }}
          >
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
              <PasswordField
                id="current-password"
                label="当前密码"
                value={currentPassword}
                onChange={(value) => {
                  setCurrentPassword(value);
                  if (invalidCurrentPassword) mutation.reset();
                }}
                autoComplete="current-password"
                inputRef={currentPasswordRef}
                error={invalidCurrentPassword ? '当前密码验证失败，请重新输入。' : undefined}
              />
              <PasswordField
                id="new-password"
                label="新密码（至少 12 位）"
                value={newPassword}
                onChange={setNewPassword}
                autoComplete="new-password"
                minLength={12}
              />
              <PasswordField
                id="confirm-password"
                label="确认新密码"
                value={confirmation}
                onChange={setConfirmation}
                autoComplete="new-password"
                minLength={12}
                error={mismatch ? '两次输入的新密码不一致。' : undefined}
              />
              <Button
                type="submit"
                className="mt-1 w-full"
                isDisabled={mismatch}
                isPending={mutation.isPending}
                size="lg"
              >
                {mutation.isPending && <Spinner color="current" size="sm" aria-hidden />}
                {mutation.isPending ? '正在修改…' : '修改密码并退出'}
              </Button>
            </div>
          </Form>
        </Card.Content>
      </Card>
    </div>
  );
}
