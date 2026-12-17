import { cn, descriptionVariants, errorMessageVariants, Label } from '@heroui/react';
import { cloneElement, type ComponentProps, type ReactElement, type ReactNode, useId } from 'react';

type InputAttributes = Pick<
  ComponentProps<'input'>,
  'id' | 'disabled' | 'required' | 'aria-describedby' | 'aria-invalid'
>;
export type FieldProps = {
  label: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  className?: string;
  compact?: boolean;
  children: ReactElement<InputAttributes>;
};
export function FormField({
  label,
  description,
  error,
  disabled,
  required,
  invalid,
  compact,
  children,
  className,
}: FieldProps) {
  // 这里也能绑定独立编辑器。使用静态样式，避免提示文字接入外层 Modal 的描述插槽。
  const uid = useId();
  const control = children.props;
  const id = control.id ?? uid;
  const details = [control['aria-describedby'], description && id + '-hint', error && id + '-error']
    .filter(Boolean)
    .join(' ');
  return (
    <div
      data-invalid={invalid || !!error || undefined}
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5',
        compact && 'relative gap-0',
        className,
      )}
    >
      <Label isRequired={!!required} htmlFor={id} className={compact ? 'sr-only' : undefined}>
        {label}
      </Label>
      {cloneElement(children, {
        id,
        disabled: disabled || control.disabled,
        required: required || control.required,
        'aria-invalid': invalid || !!error || control['aria-invalid'],
        'aria-describedby': details || undefined,
      })}
      {description && (
        <p className={descriptionVariants()} id={id + '-hint'}>
          {description}
        </p>
      )}
      {error && (
        <p className={errorMessageVariants()} role="alert" id={id + '-error'}>
          {error}
        </p>
      )}
    </div>
  );
}
