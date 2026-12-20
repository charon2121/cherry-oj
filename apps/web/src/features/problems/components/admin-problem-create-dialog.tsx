import {
  Button,
  Form,
  Input,
  Label,
  Modal,
  Radio,
  RadioGroup,
  Spinner,
  Typography,
} from '@heroui/react';
import { useForm } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import { Lock, Plus } from 'lucide-react';
import { type KeyboardEvent, useCallback, useRef, useState } from 'react';

import { FormField } from '@/components/form-field';
import { SelectField } from '@/components/select-field';
import {
  adminLanguageKeys,
  listLanguageSettings,
} from '@/features/admin-languages/api/admin-languages-api';
import type { CreateProblemRequest } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';

import { codeModeLabels } from '../lib/code-mode';
import {
  problemTitleLimit,
  randomSlugSuffix,
  suggestProblemSlug,
  validProblemSlug,
} from '../lib/problem-identity';
import { ProblemSlugField } from './problem-slug-field';

type CreateDraft = Pick<CreateProblemRequest, 'title' | 'codeMode' | 'languageId'> & {
  // null 跟随题名，手动清空则保留空串，让管理员继续输入。
  slug: string | null;
};

const defaults: CreateDraft = {
  slug: null,
  title: '',
  codeMode: 'ACM',
  languageId: '',
};

function recentLanguage(key: string | undefined) {
  try {
    return key ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function createErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return '创建失败，请稍后重试。';
  if (error.status === 409 && error.code !== 'SESSION_CHANGED')
    return '这个题目标识已经存在，请更换后重试。';
  const requestSuffix = error.requestId ? ` 请求编号：${error.requestId}` : '';
  return `${error.problem?.detail ?? '创建失败，请稍后重试。'}${requestSuffix}`;
}

function slugErrorMessage(error: unknown) {
  if (error instanceof ApiError && error.status === 409 && error.code !== 'SESSION_CHANGED') {
    return '这个题目标识已经存在，请更换后重试。';
  }
  return undefined;
}

export function AdminProblemCreateDialog({
  adminId,
  creating,
  onCreate,
}: {
  adminId?: string | undefined;
  creating: boolean;
  onCreate: (values: CreateProblemRequest) => Promise<void>;
}) {
  const preferenceKey = adminId && 'cherry-oj.create-language.' + adminId;
  const [recent, setRecent] = useState(() => recentLanguage(preferenceKey));
  const [suffix, setSuffix] = useState(randomSlugSuffix);
  function slugFor({ slug, title }: CreateDraft) {
    return slug ?? (title.trim() ? suggestProblemSlug(title, '', suffix) : '');
  }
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
  const focusTitle = useCallback((node: HTMLInputElement | null) => {
    titleInputRef.current = node;
    node?.focus({ preventScroll: true });
  }, []);
  const slugInputRef = useRef<HTMLInputElement>(null);
  const languageRef = useRef<HTMLButtonElement>(null);
  const unavailable = !languages?.length;
  // 目录变化后不能把已移除的语言带入新题，也不随意选中第一项。
  const preferred = languages?.find(({ id }) => id === recent)?.id ?? '';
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
    onSubmit: async ({ value }) => {
      if (unavailable || languageError || creating) return;
      const nextErrors: typeof errors = {};
      const title = value.title.trim();
      const slug = slugFor(value).trim();
      const languageId = value.languageId || preferred;
      if (!title) nextErrors.title = '请输入题目标题。';
      else if (title.length > problemTitleLimit) nextErrors.title = '标题不能超过 512 个字符。';
      if (!slug) nextErrors.slug = '请输入题目标识。';
      else if (!validProblemSlug(slug)) {
        nextErrors.slug = '请用小写字母或数字，单词间用一个连字符分隔。';
      }
      if (!languages?.some(({ id }) => id === languageId)) nextErrors.language = '请选择题目语言。';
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
        await onCreate({
          title,
          slug,
          languageId,
          codeMode: value.codeMode,
          difficulty: 'UNRATED',
        });
      } catch (error) {
        const slugError = slugErrorMessage(error);
        if (slugError) window.requestAnimationFrame(() => slugInputRef.current?.focus());
        setErrors(slugError ? { slug: slugError } : { form: createErrorMessage(error) });
        return;
      }
      setRecent(languageId);
      try {
        if (preferenceKey) window.localStorage.setItem(preferenceKey, languageId);
      } catch {
        // 禁用本机存储时仅保留本次会话的偏好，不影响已经创建的题目。
      }
      resetDraft();
      setOpen(false);
    },
  });

  function resetDraft() {
    form.reset();
    setSuffix(randomSlugSuffix());
    setErrors({});
  }

  function focusNext(slugError?: string) {
    if (!form.getFieldValue('title').trim()) titleInputRef.current?.focus();
    else if (
      unavailable ||
      languageError ||
      slugError ||
      !validProblemSlug(slugFor(form.state.values).trim())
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
    <Modal
      isOpen={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && creating) return;
        setOpen(nextOpen);
        if (!nextOpen) setErrors({});
      }}
    >
      <Button>
        <Plus aria-hidden="true" />
        <form.Subscribe selector={(state) => state.isDefaultValue}>
          {(pristine) => (pristine ? '新建题目' : '继续新建题目')}
        </form.Subscribe>
      </Button>
      <Modal.Backdrop>
        <Modal.Container size="lg">
          <Modal.Dialog className="scroll-pb-20 gap-4 overflow-y-auto max-sm:p-4 sm:max-w-xl">
            <Modal.Header className="flex-row items-center gap-3">
              <Modal.Heading>新建题目</Modal.Heading>
              <Typography type="body-sm" color="muted" className="inline-flex items-center gap-1">
                <Lock aria-hidden className="size-3.5" /> 私有草稿
              </Typography>
            </Modal.Header>
            <Form
              validationBehavior="aria"
              className="@container grid min-w-0 gap-4"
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
                      ref={focusTitle}
                      value={field.state.value}
                      maxLength={problemTitleLimit}
                      enterKeyHint="next"
                      onKeyDown={advanceOnEnter}
                      disabled={creating}
                      onChange={(event) => {
                        field.handleChange(event.target.value);
                        if (form.getFieldValue('slug') === null) clearError('slug');
                        clearError('title');
                      }}
                    />
                  </FormField>
                )}
              </form.Field>
              <form.Subscribe selector={({ values }) => slugFor(values)}>
                {(slug) => (
                  <form.Field name="slug">
                    {(field) => (
                      <ProblemSlugField
                        label="题目标识"
                        generatedPrefix={
                          field.state.value === null ? slug.replace('-' + suffix, '') : undefined
                        }
                        inputRef={slugInputRef}
                        onKeyDown={advanceOnEnter}
                        onGenerated={focusNext}
                        getTitle={() => form.getFieldValue('title')}
                        disabled={creating}
                        value={slug}
                        error={errors.slug}
                        onChange={(value) => {
                          field.handleChange(value);
                          clearError('slug');
                        }}
                      />
                    )}
                  </form.Field>
                )}
              </form.Subscribe>
              <form.Field name="languageId">
                {(field) => (
                  <div className="grid min-w-0 gap-1">
                    <SelectField
                      label="初始语言"
                      searchLabel="搜索语言"
                      searchKeys
                      required
                      triggerRef={languageRef}
                      error={loadError ?? errors.language}
                      placeholder={
                        loadError ? '语言不可用' : unavailable ? '正在加载语言…' : '选择语言'
                      }
                      disabled={creating || unavailable || languageError}
                      value={field.state.value || preferred}
                      onValueChange={(value) => {
                        field.handleChange(value);
                        clearError('language');
                      }}
                      items={(languages ?? []).map((language) => ({
                        value: language.id,
                        label: language.displayName,
                      }))}
                    />
                    {loadError && (
                      <Button
                        variant="ghost"
                        isPending={loadingLanguages}
                        onPress={() => void refetch()}
                      >
                        {loadingLanguages && <Spinner size="sm" color="current" />}
                        重新加载语言
                      </Button>
                    )}
                  </div>
                )}
              </form.Field>
              <form.Field name="codeMode">
                {(field) => (
                  <fieldset className="min-w-0" disabled={creating}>
                    <legend className="text-sm font-semibold">
                      代码模式{' '}
                      <span className="text-muted ml-1 text-sm font-normal">创建后不可更改</span>
                    </legend>
                    <RadioGroup
                      name="codeMode"
                      aria-label="代码模式"
                      value={field.state.value}
                      isDisabled={creating}
                      onChange={(value) => {
                        if (value === 'ACM' || value === 'CORE') field.handleChange(value);
                      }}
                      className="mt-2 grid min-w-0 gap-3 @lg:grid-cols-2"
                    >
                      {(['ACM', 'CORE'] as const).map((mode) => (
                        <Radio key={mode} value={mode} className="mt-0 min-w-0">
                          <Radio.Content className="border-border data-selected:border-accent data-selected:bg-accent-soft data-hovered:not-data-selected:border-foreground/30 rounded-field w-full flex-1 items-start gap-3 border p-3 transition-colors motion-reduce:transition-none">
                            <Radio.Control className="mt-0.5">
                              <Radio.Indicator />
                            </Radio.Control>
                            <span className="grid min-w-0 gap-1">
                              <Label>{codeModeLabels[mode]}</Label>
                              <span className="text-muted text-sm font-normal text-pretty">
                                {mode === 'ACM'
                                  ? '提交完整程序，自行读写'
                                  : '提交函数或类，需配置判题驱动'}
                              </span>
                            </span>
                          </Radio.Content>
                        </Radio>
                      ))}
                    </RadioGroup>
                  </fieldset>
                )}
              </form.Field>
              {errors.form ? (
                <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
                  {errors.form}
                </p>
              ) : null}
              <Modal.Footer className="bg-overlay border-separator sticky -bottom-4 z-10 -mb-4 border-t pt-4 pb-4 sm:-bottom-6 sm:-mb-6 sm:pb-6 max-sm:[&_button]:px-2">
                <form.Subscribe selector={(state) => state.isDefaultValue}>
                  {(pristine) => (
                    <>
                      {!pristine && (
                        <Button
                          variant="ghost"
                          className="mr-auto"
                          isDisabled={creating}
                          onPress={() => {
                            resetDraft();
                            titleInputRef.current?.focus();
                          }}
                          size="lg"
                        >
                          清空
                        </Button>
                      )}
                      <Button slot="close" variant="outline" size="lg" isDisabled={creating}>
                        {pristine ? '取消' : '暂时关闭'}
                      </Button>
                    </>
                  )}
                </form.Subscribe>
                <Button
                  type="submit"
                  isDisabled={unavailable || languageError}
                  isPending={creating}
                  size="lg"
                >
                  {creating && <Spinner size="sm" color="current" aria-label="正在创建题目…" />}
                  创建题目
                </Button>
              </Modal.Footer>
            </Form>
            <Modal.CloseTrigger aria-label="关闭" />
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
