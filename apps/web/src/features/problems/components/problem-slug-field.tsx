import { type KeyboardEventHandler, type Ref, useRef, useState } from 'react';

import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { problemSlugLimit, suggestProblemSlug, validProblemSlug } from '../lib/problem-identity';

export function ProblemSlugField({
  label,
  value,
  onChange,
  onGenerated,
  onKeyDown,
  getTitle,
  inputRef,
  error,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onGenerated?: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  getTitle: () => string;
  inputRef?: Ref<HTMLInputElement>;
  error?: string | undefined;
  disabled?: boolean;
}) {
  const generated = useRef<{ original: string; value: string } | null>(null);
  const [editing, setEditing] = useState(false);
  // 连字符是合法的单词分隔符，输入中途不把尚未补齐的下一段标红。
  const composingWord = editing && value.endsWith('-') && validProblemSlug(value.slice(0, -1));
  const invalid = value !== '' && !composingWord && !validProblemSlug(value);
  function generate() {
    const original = generated.current?.value === value ? generated.current.original : value;
    const suffix = (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0)
      .toString(36)
      .padStart(7, '0');
    const result = suggestProblemSlug(getTitle(), original, suffix);
    generated.current = { original: original || result.replace('-' + suffix, ''), value: result };
    onChange(result);
    onGenerated?.();
  }
  return (
    <div className="relative min-w-0">
      <FormField
        label={label}
        required
        invalid={!!error || invalid}
        error={error || (invalid ? '请用小写字母或数字，单词间用一个连字符分隔。' : undefined)}
        description={
          !invalid &&
          !error && <span className="block truncate font-mono">/problems/{value || '…'}</span>
        }
      >
        <Input
          ref={inputRef}
          value={value}
          disabled={disabled}
          className="font-mono"
          placeholder="例如 range-sum"
          enterKeyHint={onKeyDown ? 'next' : undefined}
          onKeyDown={onKeyDown}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={problemSlugLimit}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onChange={(event) => {
            generated.current = null;
            onChange(event.target.value.toLowerCase());
          }}
        />
      </FormField>
      <Button
        variant="ghost"
        className="text-primary absolute -top-1.5 right-0 px-1"
        disabled={disabled}
        onClick={generate}
      >
        {value ? '换一个标识' : '生成标识'}
      </Button>
    </div>
  );
}
