import { type Ref } from 'react';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import { type FieldProps, FormField } from './form-field';
type SelectFieldProps = Omit<FieldProps, 'children' | 'label'> & {
  label: string;
  labelPlacement?: 'stacked' | 'hidden';
  triggerRef?: Ref<HTMLButtonElement>;
  items: readonly { value: string; label: string }[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
};
export function SelectField({
  items,
  value,
  onValueChange,
  triggerRef,
  labelPlacement,
  placeholder,
  ...field
}: SelectFieldProps) {
  const compact = labelPlacement === 'hidden';
  return (
    <Select
      items={items}
      value={value}
      disabled={field.disabled}
      onValueChange={(next) => onValueChange(next ?? '')}
    >
      <FormField {...field} compact={compact}>
        <SelectTrigger
          aria-required={field.required}
          className={compact ? 'max-w-full' : 'w-full min-w-0'}
          ref={triggerRef}
          size={compact ? 'sm' : 'default'}
          aria-label={compact ? field.label : undefined}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
      </FormField>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
