import { Input } from '@heroui/react';

import { FormField } from '@/components/form-field';
import type { AnswerPlan } from '@/generated/api';

import { unitFields } from '../lib/build-plan';

export function AuthoringLimits({
  limits,
  error,
  onChange,
  prefix = '',
}: {
  limits: AnswerPlan['limits'];
  error?: { key: keyof typeof unitFields; message: string } | undefined;
  onChange: (limits: AnswerPlan['limits']) => void;
  prefix?: string;
}) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
      {(Object.keys(unitFields) as (keyof typeof unitFields)[]).map((field) => {
        const { label, scale, max } = unitFields[field];
        return (
          <FormField key={field} label={label} error={error?.key === field && error.message}>
            <Input
              data-plan-field={prefix + 'limits.' + field}
              type="number"
              step="any"
              min={1 / scale}
              max={max}
              value={limits[field] === 0 ? '' : limits[field] / scale}
              onChange={(e) => {
                const entered = Number(e.target.value);
                const rounded = Math.round(entered * scale);
                onChange({
                  ...limits,
                  [field]: rounded / scale === entered ? rounded : entered * scale,
                });
              }}
            />
          </FormField>
        );
      })}
    </div>
  );
}
