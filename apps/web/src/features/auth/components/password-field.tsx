import { Eye, EyeOff } from 'lucide-react';
import { type Ref, useState } from 'react';

import { Button } from '@/components/ui/button';
import { FieldDescription } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type PasswordFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  minLength?: number;
  invalid?: boolean;
  errorDescriptionId?: string;
  inputRef?: Ref<HTMLInputElement>;
};

export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  minLength = 1,
  invalid = false,
  errorDescriptionId,
  inputRef,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const capsLockId = `${id}-caps-lock`;
  const describedBy = [invalid ? errorDescriptionId : undefined, capsLock ? capsLockId : undefined]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          ref={inputRef}
          id={id}
          name={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          required
          minLength={minLength}
          maxLength={128}
          aria-invalid={invalid}
          aria-describedby={describedBy || undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyUp={(event) => setCapsLock(event.getModifierState('CapsLock'))}
          onKeyDown={(event) => setCapsLock(event.getModifierState('CapsLock'))}
          onBlur={() => setCapsLock(false)}
          className="pr-12"
        />
        <Button
          aria-pressed={visible}
          className="absolute top-1 right-1"
          type="button"
          variant="ghost"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? '隐藏密码' : '显示密码'}
          title={visible ? '隐藏密码' : '显示密码'}
          size="icon"
        >
          {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </Button>
      </div>
      {capsLock ? (
        <FieldDescription
          id={capsLockId}
          role="status"
          className="text-amber-800 dark:text-amber-400"
        >
          大写锁定已开启
        </FieldDescription>
      ) : null}
    </div>
  );
}
