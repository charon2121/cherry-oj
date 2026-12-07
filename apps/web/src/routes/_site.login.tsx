import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { useState } from 'react';

import { LoginPageView } from '@/app/pages/login-page';
import { login } from '@/features/auth/api/auth-api';
import { authKeys, sessionQueryOptions } from '@/features/auth/api/session-query';
import { authErrorMessage } from '@/features/auth/lib/auth-error-message';
import {
  isPasswordChangePath,
  passwordChangeHref,
  safeReturnPath,
} from '@/features/auth/lib/safe-return-path';

function loginDestination(returnTo: string, passwordChangeRequired: boolean) {
  return passwordChangeRequired && !isPasswordChangePath(returnTo)
    ? passwordChangeHref(returnTo)
    : returnTo;
}

export const Route = createFileRoute('/_site/login')({
  validateSearch: (search: Record<string, unknown>) => ({
    returnTo: safeReturnPath(search.returnTo),
  }),
  beforeLoad: async ({ context, search }) => {
    const session = await context.queryClient.ensureQueryData(sessionQueryOptions());
    if (session.authenticated) {
      // TanStack Router represents redirects as throwable navigation instructions, not Error.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw redirect({
        href: loginDestination(search.returnTo, session.user.passwordChangeRequired),
      });
    }
  },
  component: LoginPage,
});

function LoginPage() {
  const { returnTo } = Route.useSearch();
  const queryClient = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const mutation = useMutation({
    mutationFn: login,
    onSuccess: (session) => {
      queryClient.setQueryData(authKeys.session(), session);
      setPassword('');
      window.location.assign(loginDestination(returnTo, session.user.passwordChangeRequired));
    },
  });

  return (
    <LoginPageView
      errorMessage={mutation.isError ? authErrorMessage(mutation.error) : undefined}
      password={password}
      pending={mutation.isPending}
      username={username}
      onPasswordChange={setPassword}
      onSubmit={() => mutation.mutate({ username, password })}
      onUsernameChange={setUsername}
    />
  );
}
