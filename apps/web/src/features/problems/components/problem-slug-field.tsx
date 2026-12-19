import { Button, FieldError, InputGroup, Label, TextField } from '@heroui/react';
import { type KeyboardEventHandler, type Ref, useRef, useState } from 'react';

import {
  problemSlugLimit,
  randomSlugSuffix,
  suggestProblemSlug,
  validProblemSlug,
} from '../lib/problem-identity';

export function ProblemSlugField({
  label,
  value,
  generatedPrefix,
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
  generatedPrefix?: string | undefined;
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
    const original =
      generated.current?.value === value ? generated.current.original : (generatedPrefix ?? value);
    const suffix = randomSlugSuffix();
    const result = suggestProblemSlug(getTitle(), original, suffix);
    generated.current = { original: original || result.replace('-' + suffix, ''), value: result };
    onChange(result);
    onGenerated?.();
  }
  const issue = error || (invalid ? '请用小写字母或数字，单词间用一个连字符分隔。' : undefined);
  return (
    <TextField
      className="@container min-w-0 gap-1.5"
      isRequired
      isInvalid={!!issue}
      isDisabled={disabled}
      validationBehavior="aria"
      value={value}
      onChange={(next) => {
        generated.current = null;
        onChange(next.toLowerCase());
      }}
    >
      <Label>{label}</Label>
      <InputGroup fullWidth isInvalid={!!issue}>
        <InputGroup.Prefix className="font-mono text-sm @max-[22rem]:sr-only">
          /problems/
        </InputGroup.Prefix>
        <InputGroup.Input
          ref={inputRef}
          className="pl-0.5 font-mono"
          placeholder="例如 range-sum"
          enterKeyHint={onKeyDown ? 'next' : undefined}
          onKeyDown={onKeyDown}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={problemSlugLimit}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
        />
        <InputGroup.Suffix>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-accent-soft-foreground"
            isDisabled={disabled}
            onPress={generate}
          >
            {value ? '换一个标识' : '生成标识'}
          </Button>
        </InputGroup.Suffix>
      </InputGroup>
      <FieldError>{issue}</FieldError>
    </TextField>
  );
}
