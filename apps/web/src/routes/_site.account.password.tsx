import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { FieldError } from '@/components/ui/field';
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
      <Card className="gap-6 py-6">
        <CardHeader className="gap-4 px-6">
          <img src="/brand-mark.svg" alt="" className="size-8" />
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">修改登录密码</h1>
            <p className="text-muted-foreground min-w-0 text-sm">
              设置新密码后将自动退出当前及所有已登录会话，请使用新密码重新登录。
            </p>
          </div>
        </CardHeader>
        <CardContent className="min-w-0 px-6">
          <ErrorNotice
            message={
              mutation.isError && !invalidCurrentPassword
                ? authErrorMessage(mutation.error)
                : undefined
            }
          />
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!mismatch && !mutation.isPending)
                mutation.mutate({ currentPassword, newPassword });
            }}
          >
            <div className="grid min-w-0 gap-4">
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
                invalid={invalidCurrentPassword}
                errorDescriptionId="current-password-error"
              />
              {invalidCurrentPassword ? (
                <FieldError id="current-password-error">当前密码验证失败，请重新输入。</FieldError>
              ) : null}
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
                invalid={mismatch}
                errorDescriptionId="password-mismatch"
              />
              {mismatch ? (
                <FieldError id="password-mismatch">两次输入的新密码不一致。</FieldError>
              ) : null}
              <Button
                type="submit"
                className="mt-1 w-full"
                disabled={mismatch}
                loading={mutation.isPending}
                loadingLabel="正在修改…"
                size="lg"
              >
                修改密码并退出
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
