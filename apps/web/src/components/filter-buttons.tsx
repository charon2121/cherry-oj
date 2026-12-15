import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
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
          variant={option.value === value ? 'default' : 'outline'}
          aria-pressed={option.value === value}
          className="forced-colors:aria-pressed:outline"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </ButtonGroup>
  );
}
