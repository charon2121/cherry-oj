import {
  Button,
  Checkbox,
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
              <form.Field name="start">
                {(field) => (
                  <Checkbox
                    isSelected={field.state.value === 'test-data'}
                    onChange={(checked) => field.handleChange(checked ? 'test-data' : 'statement')}
                    isDisabled={creating}
                  >
                    <Checkbox.Content className="gap-2 text-sm">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      创建后直接准备测试数据
                    </Checkbox.Content>
                  </Checkbox>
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
                            form.reset();
                            setErrors({});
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
