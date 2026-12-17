import { FieldError, Input, Label, TextField } from '@heroui/react';
import type { Ref } from 'react';

const usernamePattern = String.raw`[A-Za-z0-9][A-Za-z0-9._\-]{2,63}`;
const validUsername = new RegExp(`^${usernamePattern}$`);

function usernameIssue(value: string) {
  if (!value) return '请输入用户名。';
  if (value.length < 3 || value.length > 64) return '用户名需为 3–64 个字符。';
  if (!/^[A-Za-z0-9]/.test(value)) return '请以英文字母或数字开头。';
  if (!validUsername.test(value)) return '仅可使用英文字母、数字及 . _ -';
}

type UsernameFieldProps = {
  value: string;
  onChange: (value: string) => void;
  purpose: 'login' | 'create';
  inputRef?: Ref<HTMLInputElement>;
  readOnly?: boolean;
  error?: string | undefined;
};

export function UsernameField({
  value,
  onChange,
  purpose,
  inputRef,
  readOnly = false,
  error,
}: UsernameFieldProps) {
  const issue = usernameIssue(value);
  return (
    <TextField
      id="username"
      name="username"
      autoComplete={purpose === 'login' ? 'username' : 'off'}
      // eslint-disable-next-line jsx-a11y/no-autofocus -- 主动打开新建账号弹窗时直接输入用户名。
      autoFocus={purpose === 'create'}
      fullWidth
      isRequired
      isReadOnly={readOnly}
      // 首次报错交给原生校验，改对后立即撤下旧提示，服务端错误仍有优先级。
      {...(issue && !error ? {} : { isInvalid: !!error })}
      minLength={3}
      maxLength={64}
      pattern={usernamePattern}
      value={value}
      onChange={onChange}
    >
      <Label>用户名</Label>
      <Input ref={inputRef} />
      <div className="min-h-lh text-xs">
        <FieldError>{error ? <span role="alert">{error}</span> : issue}</FieldError>
      </div>
    </TextField>
  );
}
