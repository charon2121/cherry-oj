import { useForm } from '@tanstack/react-form';
import { Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Text } from '@/components/ui/typography';
import type { ProblemCodeMode, ProblemDifficulty } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

import { codeModeLabels } from '../lib/code-mode';

type CreateValues = {
  slug: string;
  title: string;
  difficulty: ProblemDifficulty;
  codeMode: ProblemCodeMode;
  languageId: string;
};

type LanguageOption = { id: string; displayName: string };

// 初始语言由管理员明确选择：按编号取第一项会落到 C，写死 C++ 又回到前端维护语言名单的老路。
const defaults: CreateValues = {
  slug: '',
  title: '',
  difficulty: 'UNRATED',
  codeMode: 'ACM',
  languageId: '',
};
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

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
  languages,
  languageError,
  loadingLanguages,
  onRetryLanguages,
  onCreate,
}: {
  creating: boolean;
  /** 平台语言表（管理端语言接口）；还在加载或加载失败时为 undefined。 */
  languages: readonly LanguageOption[] | undefined;
  languageError: boolean;
  loadingLanguages: boolean;
  onRetryLanguages: () => void;
  onCreate: (values: CreateValues) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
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

  useEffect(() => {
    if (open) titleInputRef.current?.focus();
  }, [open]);

  const form = useForm({
    defaultValues: defaults,
    onSubmit: async ({ value }) => {
      if (unavailable || languageError || creating) return;
      const nextErrors: typeof errors = {};
      const title = value.title.trim();
      const slug = value.slug.trim();
      if (!title) nextErrors.title = '请输入题目标题。';
      else if (title.length > 160) nextErrors.title = '标题不能超过 160 个字符。';
      if (!slug) nextErrors.slug = '请输入题目标识。';
      else if (slug.length < 3 || slug.length > 80 || !slugPattern.test(slug)) {
        nextErrors.slug = '请使用 3～80 位小写字母、数字和连字符。';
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
        await onCreate({ ...value, title, slug });
        form.reset();
        setErrors({});
        setOpen(false);
      } catch (error) {
        const slugError = slugErrorMessage(error);
        if (slugError) slugInputRef.current?.focus();
        setErrors(slugError ? { slug: slugError } : { form: createErrorMessage(error) });
      }
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && creating) return;
        setOpen(nextOpen);
        if (!nextOpen && !creating) {
          form.reset();
          setErrors({});
        }
      }}
    >
      <DialogTrigger render={<Button size="sm" />}>
        <Plus aria-hidden="true" />
        新建题目
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新建题目</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-5"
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
                  maxLength={160}
                  onChange={(event) => {
                    field.handleChange(event.target.value);
                    setErrors((current) =>
                      Object.fromEntries(
                        Object.entries(current).filter(
                          ([key]) => key !== 'title' && key !== 'form',
                        ),
                      ),
                    );
                  }}
                />
              </FormField>
            )}
          </form.Field>
          <form.Field name="slug">
            {(field) => (
              <FormField
                label="题目标识"
                required
                invalid={Boolean(errors.slug)}
                error={errors.slug}
              >
                <Input
                  value={field.state.value}
                  ref={slugInputRef}
                  spellCheck={false}
                  autoCapitalize="none"
                  minLength={3}
                  maxLength={80}
                  onChange={(event) => {
                    field.handleChange(event.target.value.toLowerCase());
                    setErrors((current) =>
                      Object.fromEntries(
                        Object.entries(current).filter(([key]) => key !== 'slug' && key !== 'form'),
                      ),
                    );
                  }}
                />
              </FormField>
            )}
          </form.Field>
          <form.Field name="difficulty">
            {(field) => (
              <SelectField
                label="初始难度"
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
                      size="sm"
                      loading={loadingLanguages}
                      onClick={onRetryLanguages}
                    >
                      重新加载语言
                    </Button>
                  ) : (
                    '选择初始作答语言，创建后还可以添加。'
                  )
                }
                placeholder={loadError ? '语言不可用' : unavailable ? '正在加载语言…' : '选择语言'}
                disabled={unavailable || languageError}
                value={field.state.value}
                onValueChange={(value) => {
                  field.handleChange(value);
                  setErrors((current) =>
                    Object.fromEntries(
                      Object.entries(current).filter(
                        ([key]) => key !== 'form' && key !== 'language',
                      ),
                    ),
                  );
                }}
                items={(languages ?? []).map((language) => ({
                  value: language.id,
                  label: language.displayName,
                }))}
              />
            )}
          </form.Field>
          <form.Field name="codeMode">
            {(field) => (
              <SelectField
                label="代码模式"
                description="创建后不可更改。"
                value={field.state.value}
                onValueChange={(value) => field.handleChange(value as ProblemCodeMode)}
                items={[
                  { value: 'ACM', label: `${codeModeLabels.ACM} · 完整程序` },
                  { value: 'CORE', label: `${codeModeLabels.CORE} · 函数或类` },
                ]}
              />
            )}
          </form.Field>
          {errors.form ? (
            <Text className="text-danger" size="sm" role="alert">
              {errors.form}
            </Text>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button variant="secondary" />} disabled={creating}>
              取消
            </DialogClose>
            <Button
              type="submit"
              disabled={unavailable || languageError}
              loading={creating}
              loadingLabel="正在创建题目…"
            >
              创建题目
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
