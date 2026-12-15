import { useForm } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { type KeyboardEvent, useId, useRef, useState } from 'react';

import { FormField } from '@/components/form-field';
import { SelectField } from '@/components/select-field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  adminLanguageKeys,
  listLanguageSettings,
} from '@/features/admin-languages/api/admin-languages-api';
import type { ProblemCodeMode, ProblemDifficulty } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

import { codeModeLabels } from '../lib/code-mode';
import { problemTitleLimit, validProblemSlug } from '../lib/problem-identity';
import { ProblemSlugField } from './problem-slug-field';

type CreateValues = {
  slug: string;
  title: string;
  difficulty: ProblemDifficulty;
  codeMode: ProblemCodeMode;
  languageId: string;
};

// 初始语言由管理员明确选择：按编号取第一项会落到 C，写死 C++ 又回到前端维护语言名单的老路。
const defaults: CreateValues & { start: 'statement' | 'test-data' } = {
  slug: '',
  title: '',
  difficulty: 'UNRATED',
  codeMode: 'ACM',
  languageId: '',
  start: 'statement',
};

function createErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return '创建失败，请稍后重试。';
  if (error.status === 409) return '这个题目标识已经存在，请更换后重试。';
  const requestSuffix = error.requestId ? ` 请求编号：${error.requestId}` : '';
  return `${error.problem?.detail ?? '创建失败，请稍后重试。'}${requestSuffix}`;
}

function slugErrorMessage(error: unknown) {
  if (error instanceof ApiError && error.status === 409) {
    return '这个题目标识已经存在，请更换后重试。';
  }
  return undefined;
}

export function AdminProblemCreateDialog({
  creating,
  onCreate,
}: {
  creating: boolean;
  onCreate: (values: CreateValues, start: 'statement' | 'test-data') => Promise<void>;
}) {
  const prefix = useId();
  const [open, setOpen] = useState(false);
  const {
    data: languages,
    isError: languageError,
    isFetching: loadingLanguages,
    refetch,
  } = useQuery({
    queryKey: adminLanguageKeys.all,
    queryFn: ({ signal }) => listLanguageSettings(signal),
    enabled: open,
  });
  const titleInputRef = useRef<HTMLInputElement>(null);
  const slugInputRef = useRef<HTMLInputElement>(null);
  const languageRef = useRef<HTMLButtonElement>(null);
  const unavailable = !languages?.length;
  const loadError = languageError
    ? '语言目录加载失败。'
    : languages?.length === 0
      ? '暂无可选语言。'
      : undefined;
  const [errors, setErrors] = useState<
    Partial<Record<'slug' | 'title' | 'language' | 'form', string>>
  >({});

  const clearError = (name: 'title' | 'slug' | 'language') => {
    setErrors((current) => {
      const next = { ...current };
      delete next[name];
      delete next.form;
      return next;
    });
  };

  const form = useForm({
    defaultValues: defaults,
    onSubmit: async ({ value: { start, ...value } }) => {
      if (unavailable || languageError || creating) return;
      const nextErrors: typeof errors = {};
      const title = value.title.trim();
      const slug = value.slug.trim();
      if (!title) nextErrors.title = '请输入题目标题。';
      else if (title.length > problemTitleLimit) nextErrors.title = '标题不能超过 512 个字符。';
      if (!slug) nextErrors.slug = '请输入题目标识。';
      else if (!validProblemSlug(slug)) {
        nextErrors.slug = '请用小写字母或数字，单词间用一个连字符分隔。';
      }
      if (!languages?.some(({ id }) => id === value.languageId))
        nextErrors.language = '请选择题目语言。';
      if (Object.keys(nextErrors).length > 0) {
        setErrors(nextErrors);
        (nextErrors.title
          ? titleInputRef
          : nextErrors.slug
            ? slugInputRef
            : languageRef
        ).current?.focus();
        return;
      }
      try {
        await onCreate({ ...value, title, slug }, start);
        form.reset();
        setErrors({});
        setOpen(false);
      } catch (error) {
        const slugError = slugErrorMessage(error);
        if (slugError) window.requestAnimationFrame(() => slugInputRef.current?.focus());
        setErrors(slugError ? { slug: slugError } : { form: createErrorMessage(error) });
      }
    },
  });

  function focusNext(slugError?: string) {
    if (!form.getFieldValue('title').trim()) titleInputRef.current?.focus();
    else if (
      unavailable ||
      languageError ||
      slugError ||
      !validProblemSlug(form.getFieldValue('slug').trim())
    )
      slugInputRef.current?.focus();
    else languageRef.current?.focus();
  }

  function advanceOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return;
    event.preventDefault();
    focusNext(errors.slug);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && creating) return;
        setOpen(nextOpen);
        if (!nextOpen) setErrors({});
      }}
    >
      <DialogTrigger render={<Button />}>
        <Plus aria-hidden="true" />
        <form.Subscribe selector={(state) => state.isDefaultValue}>
          {(pristine) => (pristine ? '新建题目' : '继续新建题目')}
        </form.Subscribe>
      </DialogTrigger>
      <DialogContent
        className="scroll-pb-20 gap-4 max-sm:p-4 sm:max-w-xl"
        initialFocus={titleInputRef}
      >
        <DialogHeader className="flex-row items-baseline">
          <DialogTitle>新建题目</DialogTitle>
          <DialogDescription className="text-xs">私有草稿</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="grid min-w-0 gap-3 sm:gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="title">
            {(field) => (
              <FormField
                label="题目标题"
                required
                invalid={Boolean(errors.title)}
                error={errors.title}
              >
                <Input
                  ref={titleInputRef}
                  value={field.state.value}
                  maxLength={problemTitleLimit}
                  placeholder="例如 区间求和"
                  enterKeyHint="next"
                  onKeyDown={advanceOnEnter}
                  disabled={creating}
                  onChange={(event) => {
                    field.handleChange(event.target.value);
                    clearError('title');
                  }}
                />
              </FormField>
            )}
          </form.Field>
          <form.Field name="slug">
            {(field) => (
              <ProblemSlugField
                label="题目标识"
                inputRef={slugInputRef}
                onKeyDown={advanceOnEnter}
                onGenerated={focusNext}
                getTitle={() => form.getFieldValue('title')}
                disabled={creating}
                value={field.state.value}
                error={errors.slug}
                onChange={(value) => {
                  field.handleChange(value);
                  clearError('slug');
                }}
              />
            )}
          </form.Field>
          <div className="grid min-w-0 grid-cols-2 items-start gap-3 sm:gap-4">
            <form.Field name="languageId">
              {(field) => (
                <SelectField
                  label="初始语言"
                  required
                  triggerRef={languageRef}
                  error={loadError ?? errors.language}
                  description={
                    loadError ? (
                      <Button
                        variant="ghost"
                        loading={loadingLanguages}
                        onClick={() => void refetch()}
                      >
                        重新加载语言
                      </Button>
                    ) : null
                  }
                  placeholder={
                    loadError ? '语言不可用' : unavailable ? '正在加载语言…' : '选择语言'
                  }
                  disabled={creating || unavailable || languageError}
                  value={field.state.value}
                  onValueChange={(value) => {
                    field.handleChange(value);
                    clearError('language');
                  }}
                  items={(languages ?? []).map((language) => ({
                    value: language.id,
                    label: language.displayName,
                  }))}
                />
              )}
            </form.Field>
            <form.Field name="difficulty">
              {(field) => (
                <SelectField
                  label="初始难度"
                  disabled={creating}
                  value={field.state.value}
                  onValueChange={(value) => field.handleChange(value as ProblemDifficulty)}
                  items={[
                    { value: 'UNRATED', label: '暂不评级' },
                    { value: 'EASY', label: '简单' },
                    { value: 'MEDIUM', label: '中等' },
                    { value: 'HARD', label: '困难' },
                  ]}
                />
              )}
            </form.Field>
          </div>
          <form.Field name="codeMode">
            {(field) => (
              <fieldset className="min-w-0" disabled={creating}>
                <legend className="text-sm font-semibold">
                  代码模式{' '}
                  <span className="text-muted-foreground text-xs font-normal">创建后不可更改</span>
                </legend>
                <RadioGroup
                  name="codeMode"
                  aria-label="代码模式"
                  value={field.state.value}
                  disabled={creating}
                  onValueChange={(value: unknown) => {
                    if (value === 'ACM' || value === 'CORE') field.handleChange(value);
                  }}
                  className="mt-2 min-w-0 sm:grid-cols-2"
                >
                  {(['ACM', 'CORE'] as const).map((mode) => (
                    <label
                      htmlFor={prefix + mode}
                      key={mode}
                      className="border-input has-[[data-checked]]:border-foreground has-[[data-checked]]:bg-muted hover:border-foreground grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-1 rounded-lg border p-2 text-sm font-semibold sm:p-3"
                    >
                      <RadioGroupItem id={prefix + mode} value={mode} className="row-span-2 mt-1" />
                      {codeModeLabels[mode]}
                      <span className="text-secondary-foreground text-xs font-normal">
                        {mode === 'ACM' ? '学生提交完整程序' : '学生写函数或类，你提供判题驱动'}
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </fieldset>
            )}
          </form.Field>
          <form.Field name="start">
            {(field) => (
              <label
                htmlFor={prefix + '-test-data'}
                className="flex w-fit items-center gap-2 py-1 text-sm"
              >
                <Checkbox
                  id={prefix + '-test-data'}
                  checked={field.state.value === 'test-data'}
                  onCheckedChange={(checked) =>
                    field.handleChange(checked ? 'test-data' : 'statement')
                  }
                  disabled={creating}
                />
                创建后直接准备测试数据
              </label>
            )}
          </form.Field>
          {errors.form ? (
            <p role="alert" className="text-destructive min-w-0 text-sm">
              {errors.form}
            </p>
          ) : null}
          <DialogFooter className="bg-popover sticky -bottom-4 z-10 -mb-4 pt-3 pb-4 sm:-bottom-6 sm:-mb-6 sm:pt-4 sm:pb-6 max-sm:[&_button]:px-2">
            <form.Subscribe selector={(state) => state.isDefaultValue}>
              {(pristine) => (
                <>
                  {!pristine && (
                    <Button
                      variant="ghost"
                      className="mr-auto"
                      disabled={creating}
                      onClick={() => {
                        form.reset();
                        setErrors({});
                        titleInputRef.current?.focus();
                      }}
                      size="lg"
                    >
                      清空
                    </Button>
                  )}
                  <DialogClose render={<Button variant="outline" size="lg" />} disabled={creating}>
                    {pristine ? '取消' : '暂时关闭'}
                  </DialogClose>
                </>
              )}
            </form.Subscribe>
            <Button
              type="submit"
              disabled={unavailable || languageError}
              loading={creating}
              loadingLabel="正在创建题目…"
              size="lg"
            >
              创建题目
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
