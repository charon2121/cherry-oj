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

  return (
    <TextField
      id={id}
      name={id}
      type={visible ? 'text' : 'password'}
      autoComplete={autoComplete}
      isRequired
      minLength={minLength}
      maxLength={128}
      isInvalid={Boolean(error)}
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
      {capsLock && (
        <Description role="status" className="text-warning-soft-foreground">
          大写锁定已开启
        </Description>
      )}
      <FieldError>{error ? <span role="alert">{error}</span> : undefined}</FieldError>
    </TextField>
  );
}
