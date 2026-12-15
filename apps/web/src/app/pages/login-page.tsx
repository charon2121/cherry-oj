import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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
      <Card className="gap-6 py-6">
        <CardHeader className="gap-4 px-6">
          <img src="/brand-mark.svg" alt="" className="size-8" />
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">登录 Cherry OJ</h1>
            <p className="text-muted-foreground min-w-0 text-sm">
              输入平台账号与密码以继续访问工作台。
            </p>
          </div>
        </CardHeader>
        <CardContent className="min-w-0 px-6">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!pending) onSubmit();
            }}
          >
            <div className="grid min-w-0 gap-4">
              <FormField label="用户名" required>
                <Input
                  id="username"
                  name="username"
                  autoComplete="username"
                  minLength={3}
                  maxLength={64}
                  pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,63}"
                  value={username}
                  onChange={(event) => onUsernameChange(event.target.value)}
                />
              </FormField>
              <PasswordField
                id="password"
                label="密码"
                autoComplete="current-password"
                value={password}
                onChange={onPasswordChange}
              />
              <Button
                type="submit"
                className="mt-1 w-full"
                loading={pending}
                loadingLabel="正在登录…"
                size="lg"
              >
                登录
              </Button>
              <ErrorNotice message={errorMessage} />
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export { LoginPageView, type LoginPageViewProps };
