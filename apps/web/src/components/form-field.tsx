import { cloneElement, type ComponentProps, type ReactElement, type ReactNode, useId } from 'react';

import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { cn } from '@/lib/utils';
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
  const uid = useId();
  const control = children.props;
  const id = control.id ?? uid;
  const details = [control['aria-describedby'], description && id + '-hint', error && id + '-error']
    .filter(Boolean)
    .join(' ');
  return (
    <Field
      data-invalid={invalid || !!error || undefined}
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5',
        compact && 'relative gap-0',
        className,
      )}
    >
      <FieldLabel htmlFor={id} className={compact ? 'sr-only' : undefined}>
        {label}
        {required && <span aria-hidden> *</span>}
      </FieldLabel>
      {cloneElement(children, {
        id,
        disabled: disabled || control.disabled,
        required: required || control.required,
        'aria-invalid': invalid || !!error || control['aria-invalid'],
        'aria-describedby': details || undefined,
      })}
      {description && <FieldDescription id={id + '-hint'}>{description}</FieldDescription>}
      {error && <FieldError id={id + '-error'}>{error}</FieldError>}
    </Field>
  );
}
