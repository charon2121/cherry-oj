import {
  Button,
  Description,
  FieldError,
  InputGroup,
  Label,
  TextField,
  Tooltip,
} from '@heroui/react';
import { Eye, EyeOff } from 'lucide-react';
import { type Ref, useState } from 'react';

type PasswordFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  minLength?: number;
  error?: string | undefined;
  inputRef?: Ref<HTMLInputElement>;
};

export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  minLength = 1,
  error,
  inputRef,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const toggleLabel = visible ? '隐藏密码' : '显示密码';
  const missing = autoComplete === 'current-password' ? `请输入${label}。` : '请输入新密码。';
  const issue = !value
    ? missing
    : value.length < minLength || value.length > 128
      ? `密码需为 ${minLength}–128 个字符。`
      : undefined;

  return (
    <TextField
      id={id}
      name={id}
      type={visible ? 'text' : 'password'}
      autoComplete={autoComplete}
      isRequired
      minLength={minLength}
      maxLength={128}
      {...(issue && !error ? {} : { isInvalid: !!error })}
      value={value}
      onChange={onChange}
      onKeyUp={(event) => setCapsLock(event.getModifierState('CapsLock'))}
      onKeyDown={(event) => setCapsLock(event.getModifierState('CapsLock'))}
      onBlur={() => setCapsLock(false)}
      fullWidth
    >
      <Label>{label}</Label>
      <InputGroup fullWidth>
        <InputGroup.Input ref={inputRef} />
        <InputGroup.Suffix className="pr-1">
          <Tooltip>
            <Button
              aria-pressed={visible}
              type="button"
              variant="ghost"
              onPress={() => setVisible((current) => !current)}
              aria-label={toggleLabel}
              isIconOnly
              size="sm"
            >
              {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            </Button>
            <Tooltip.Content>{toggleLabel}</Tooltip.Content>
          </Tooltip>
        </InputGroup.Suffix>
      </InputGroup>
      {/* 给失焦校验留一行，避免从输入框点提交时按钮在按下和松开之间移位。 */}
      <div className="min-h-lh text-xs">
        {capsLock && (
          <Description role="status" className="text-warning-soft-foreground">
            大写锁定已开启
          </Description>
        )}
        <FieldError>{error ? <span role="alert">{error}</span> : issue}</FieldError>
      </div>
    </TextField>
  );
}
