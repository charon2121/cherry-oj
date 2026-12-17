import {
  Button,
  Card,
  FieldError,
  Form,
  Input,
  Label,
  Spinner,
  TextField,
  Typography,
} from '@heroui/react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { PasswordField } from '@/features/auth/components/password-field';

type LoginPageViewProps = Readonly<{
  errorMessage: string | undefined;
  password: string;
  pending?: boolean;
  username: string;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  onUsernameChange: (value: string) => void;
}>;

function LoginPageView({
  errorMessage,
  password,
  pending = false,
  username,
  onPasswordChange,
  onSubmit,
  onUsernameChange,
}: LoginPageViewProps) {
  return (
    <div className="mx-auto flex min-h-[75dvh] w-full max-w-md flex-col justify-center px-4 py-10">
      <Card className="gap-6 p-5 sm:p-6">
        <Card.Header className="gap-4">
          <img src="/brand-mark.svg" alt="" className="size-8" />
          <Typography type="h3" render={({ children, ...props }) => <h1 {...props}>{children}</h1>}>
            登录 Cherry OJ
          </Typography>
        </Card.Header>
        <Card.Content className="min-w-0">
          <Form
            onSubmit={(event) => {
              event.preventDefault();
              if (!pending) onSubmit();
            }}
          >
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
              <TextField
                isRequired
                fullWidth
                id="username"
                name="username"
                autoComplete="username"
                minLength={3}
                maxLength={64}
                pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,63}"
                value={username}
                onChange={onUsernameChange}
              >
                <Label>用户名</Label>
                <Input />
                <FieldError />
              </TextField>
              <PasswordField
                id="password"
                label="密码"
                autoComplete="current-password"
                value={password}
                onChange={onPasswordChange}
              />
              <Button type="submit" fullWidth className="mt-1" isPending={pending} size="lg">
                {pending && <Spinner color="current" size="sm" aria-hidden />}
                {pending ? '正在登录…' : '登录'}
              </Button>
              <ErrorNotice message={errorMessage} />
            </div>
          </Form>
        </Card.Content>
      </Card>
    </div>
  );
}

export { LoginPageView, type LoginPageViewProps };
