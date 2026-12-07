import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FieldError } from '@/components/ui/field';
import { Container, Section, Stack } from '@/components/ui/layout';
import { Heading, Text } from '@/components/ui/typography';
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
    <Container className="max-w-[460px]">
      <Section className="py-6 sm:py-10">
        <Card padding="lg" className="p-6 sm:p-7">
          <Stack gap={6}>
            <div className="space-y-1.5">
              <Heading level={1} size="xl">
                修改登录密码
              </Heading>
              <Text size="sm" tone="muted">
                设置新密码后将自动退出当前及所有已登录会话，请使用新密码重新登录。
              </Text>
            </div>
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
              <Stack gap={4}>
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
                  <FieldError id="current-password-error">
                    当前密码验证失败，请重新输入。
                  </FieldError>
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
                  size="md"
                  className="mt-1 w-full"
                  disabled={mismatch}
                  loading={mutation.isPending}
                  loadingLabel="正在修改…"
                >
                  修改密码并退出
                </Button>
              </Stack>
            </form>
          </Stack>
        </Card>
      </Section>
    </Container>
  );
}
