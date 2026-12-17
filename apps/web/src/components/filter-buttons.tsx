import { Button, ButtonGroup } from '@heroui/react';
import type { ReactNode } from 'react';

export function FilterButtons<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <ButtonGroup aria-label={label} className="max-w-full">
      {options.map((option) => (
        <Button
          key={option.value}
          variant={option.value === value ? 'primary' : 'outline'}
          aria-pressed={option.value === value}
          className="forced-colors:aria-pressed:outline"
          onPress={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </ButtonGroup>
  );
}
