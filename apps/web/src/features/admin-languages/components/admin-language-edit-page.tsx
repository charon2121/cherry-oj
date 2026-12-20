import {
  Button,
  Chip,
  cn,
  Dropdown,
  Label,
  Modal,
  Spinner,
  ToggleButton,
  Tooltip,
  Typography,
  typographyVariants,
} from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker, useLocation, useRouter, useSearch } from '@tanstack/react-router';
import { Check, ChevronsUpDown, LockKeyhole } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { OptionFilter } from '@/components/option-filter';
import { RequestState } from '@/components/request-state';
import { ObjectPath } from '@/features/admin-navigation/object-path';
import { useAdminId } from '@/features/auth/lib/admin-id';
import { editorSyntax } from '@/features/languages/language';
import type { AdminLanguageSetting } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { prefixMaxBytes, utf8Size } from '@/lib/source-size';

import {
  adminLanguageKeys,
  listLanguageSettings,
  updateLanguageSetting,
} from '../api/admin-languages-api';
import { useRedirectWhenSignedOut } from './use-redirect-when-signed-out';

function PrefixEditor({ language }: { language: AdminLanguageSetting }) {
  const [compare, setCompare] = useState(false);
  const headingId = useId();
  const expectedUserId = useAdminId();
  const queryClient = useQueryClient();
  // 后台刷新不能覆盖草稿，也不能让旧稿使用新版本号提交。
  const [edit, setEdit] = useState<{ value: string; updatedAt: string }>();
  const draft = edit?.value ?? language.solutionPrefix;
  const advanced = edit !== undefined && edit.updatedAt !== language.updatedAt;
  const [confirming, setConfirming] = useState(false);
  const dirty = edit !== undefined;
  const normalized = draft.endsWith('\n') ? draft : `${draft}\n`;
  const save = useMutation({
    mutationFn: () =>
      updateLanguageSetting(expectedUserId, language.id, {
        solutionPrefix: normalized,
        expectedUpdatedAt: edit?.updatedAt ?? language.updatedAt,
      }),
    onSuccess: (saved) => {
      setEdit(undefined);
      queryClient.setQueryData<AdminLanguageSetting[]>(adminLanguageKeys.all, (items) =>
        items?.map((item) => (item.id === saved.id ? saved : item)),
      );
    },
    onSettled: () => setConfirming(false),
  });
  const conflict =
    advanced || (save.error instanceof ApiError && save.error.code === 'ROW_VERSION_CONFLICT');
  const prefixTooLarge = utf8Size(normalized) > prefixMaxBytes;
  const canSave =
    dirty && draft.trim().length > 0 && !prefixTooLarge && !conflict && !save.isPending;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 's' &&
        !event.isComposing
      ) {
        event.preventDefault();
        if (
          canSave &&
          !confirming &&
          !document.querySelector('[role="dialog"], [role="alertdialog"]')
        )
          setConfirming(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canSave, confirming]);

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && dirty,
    enableBeforeUnload: dirty,
    withResolver: true,
  });

  return (
    <section aria-labelledby={headingId} className="grid min-w-0 grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 id={headingId} className={typographyVariants({ type: 'h6' }).base()}>
            核心代码题共用的前缀代码
          </h2>
          {dirty ? (
            <Chip role="status" variant="soft" color="warning">
              未保存
            </Chip>
          ) : null}
        </div>
        <ToggleButton isSelected={compare} onChange={setCompare}>
          {compare ? '关闭对照' : '对照已保存版本'}
        </ToggleButton>
      </div>

      <div className={cn('grid min-w-0 grid-cols-1 gap-4', compare && '@3xl:grid-cols-2')}>
        {compare && (
          <CodeBlockEditor
            className="min-h-[clamp(12rem,40svh,25rem)]"
            caption={
              <h3 className="flex items-center gap-1.5 font-medium">
                <LockKeyhole className="text-muted size-3.5" aria-hidden />
                已保存版本
              </h3>
            }
            dialogTitle={`${language.displayName} 前缀代码 · 已保存版本`}
            mode="code"
            language={editorSyntax(language.id)}
            aria-label="已保存版本"
            readOnly
            value={language.solutionPrefix}
            onChange={() => undefined}
          />
        )}
        <CodeBlockEditor
          className="min-h-[clamp(12rem,40svh,25rem)]"
          caption={compare ? <h3 className="font-medium">当前编辑</h3> : undefined}
          dialogTitle={`${language.displayName} · 核心代码题共用的前缀代码`}
          key={language.id}
          mode="code"
          language={editorSyntax(language.id)}
          value={draft}
          readOnly={save.isPending}
          aria-label={`${language.displayName} 前缀代码`}
          onChange={(value) => {
            setEdit(
              value === language.solutionPrefix
                ? undefined
                : { value, updatedAt: edit?.updatedAt ?? language.updatedAt },
            );
            if (save.isError && !conflict) save.reset();
          }}
        />
      </div>
      {save.isSuccess && !dirty && save.data.updatedAt === language.updatedAt && (
        <Typography type="body-sm" className="text-success-soft-foreground" role="status">
          已保存 {language.displayName} 前缀代码
        </Typography>
      )}
      {advanced && !save.isError && (
        <Typography type="body-sm" className="text-danger-soft-foreground" role="alert">
          前缀已被其他窗口修改。当前输入仍保留，可以对照已保存版本，复制修改后再重新加载。
        </Typography>
      )}
      {dirty && (!draft.trim() || prefixTooLarge) && (
        <Typography type="body-sm" className="text-danger-soft-foreground" role="alert">
          {prefixTooLarge ? '前缀代码含末尾换行不能超过 64 KiB。' : '前缀代码不能为空。'}
        </Typography>
      )}
      {save.isError ? (
        <Typography type="body-sm" role="alert" className="text-danger-soft-foreground min-w-0">
          {apiErrorMessage(save.error, '保存失败，请稍后重试。')}
        </Typography>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {conflict ? (
          <Button
            variant="outline"
            onPress={() => {
              save.reset();
              setEdit(undefined);
              void queryClient.invalidateQueries({ queryKey: adminLanguageKeys.all });
            }}
          >
            放弃改动并重新加载
          </Button>
        ) : (
          <Button
            variant="outline"
            isDisabled={!dirty || save.isPending}
            onPress={() => setEdit(undefined)}
          >
            还原
          </Button>
        )}
        <Tooltip>
          <Button
            isDisabled={!canSave}
            aria-keyshortcuts="Meta+S Control+S"
            onPress={() => setConfirming(true)}
          >
            保存
          </Button>
          <Tooltip.Content>保存（⌘/Ctrl + S）</Tooltip.Content>
        </Tooltip>
      </div>

      <Modal.Backdrop
        isOpen={confirming}
        isDismissable={!save.isPending}
        isKeyboardDismissDisabled={save.isPending}
        onOpenChange={setConfirming}
      >
        <Modal.Container size="sm">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading className="wrap-anywhere">
                保存 {language.displayName} 前缀代码
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              {advanced && (
                <Typography type="body-sm" role="alert" className="text-danger-soft-foreground">
                  其他窗口已修改前缀。请取消后对照最新版本。
                </Typography>
              )}
              <Typography type="body-sm">
                所有核心代码题之后的提交、自测与标定立即使用新前缀，已判完的提交不变。已设置限制的题目会在公开检查里提示重新检查。
              </Typography>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="tertiary" isDisabled={save.isPending}>
                取消
              </Button>
              <Button
                isDisabled={!canSave && !save.isPending}
                isPending={save.isPending}
                onPress={() => save.mutate()}
              >
                {save.isPending && <Spinner color="current" aria-hidden size="sm" />}
                {save.isPending ? '正在保存…' : '保存'}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={blocker.status === 'blocked'}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.();
        }}
      >
        <Modal.Container size="sm">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading>离开前确认未保存内容</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <Typography type="body-sm">前缀代码的修改尚未保存，离开后会丢失。</Typography>
            </Modal.Body>
            <Modal.Footer>
              <Button variant="tertiary" slot="close">
                留在此页
              </Button>
              <Button variant="danger" onPress={() => blocker.proceed?.()}>
                放弃并离开
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </section>
  );
}

function LanguageSwitcher({
  languages,
  current,
}: {
  languages: AdminLanguageSetting[];
  current: string;
}) {
  const router = useRouter();
  const search = useSearch({ from: '/admin/languages' });
  const menu = (
    <Dropdown.Menu
      aria-label="切换语言"
      className="max-h-72"
      renderEmptyState={() => (
        <Typography type="body-sm" color="muted" role="status" className="px-3 py-2">
          没有匹配的语言
        </Typography>
      )}
    >
      {languages.map((item) => (
        <Dropdown.Item
          key={item.id}
          id={item.id}
          textValue={item.displayName}
          className="min-h-12 shrink-0"
          href={
            router.buildLocation({
              to: '/admin/languages/$languageId',
              params: { languageId: item.id },
              search,
            }).href
          }
          aria-current={item.id === current ? 'page' : undefined}
        >
          <div className="min-w-0">
            <Label className="wrap-anywhere">{item.displayName}</Label>
            <code className="text-muted block font-mono text-xs wrap-anywhere">{item.id}</code>
          </div>
          {item.id === current && (
            <Check className="text-accent ml-auto size-4 shrink-0" aria-hidden />
          )}
        </Dropdown.Item>
      ))}
    </Dropdown.Menu>
  );
  return (
    <Dropdown>
      <Button variant="secondary" className="shrink-0">
        切换语言
        <ChevronsUpDown className="size-4" aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end" className="w-80 max-w-[calc(100vw-1.5rem)]">
        {languages.length > 7 ? (
          <OptionFilter label="搜索语言" placeholder="搜索语言名称或标识">
            {menu}
          </OptionFilter>
        ) : (
          menu
        )}
      </Dropdown.Popover>
    </Dropdown>
  );
}

export function AdminLanguageEditPage({ languageId }: { languageId: string }) {
  const languages = useQuery({
    queryKey: adminLanguageKeys.all,
    queryFn: ({ signal }) => listLanguageSettings(signal),
  });
  const href = useLocation({ select: (location) => location.href });
  useRedirectWhenSignedOut(languages.error, href);
  const language = languages.data?.find((item) => item.id === languageId);

  const state = languages.isPending ? (
    <RequestState variant="loading" size="page" title="正在加载…" progressLabel="正在加载…">
      {null}
    </RequestState>
  ) : languages.isError && !language ? (
    <RequestState
      variant="error"
      size="page"
      title="语言加载失败"
      action={
        <Button variant="outline" onPress={() => void languages.refetch()} size="lg">
          重试
        </Button>
      }
    >
      {apiErrorMessage(languages.error, '请稍后重试。')}
    </RequestState>
  ) : language === undefined ? (
    <RequestState variant="empty" size="page" title="没有这门语言">
      {null}
    </RequestState>
  ) : undefined;

  return (
    <div className="@container grid grid-cols-[minmax(0,1fr)] gap-5 py-6 sm:py-8">
      <header className="flex min-w-0 items-center justify-between gap-3">
        <ObjectPath>
          <div className="flex min-w-0 flex-col gap-x-3 @sm:flex-row @sm:items-center">
            <h1
              aria-current="page"
              className={typographyVariants({ type: 'h3' }).base({
                class: 'min-w-0 wrap-anywhere',
              })}
            >
              {language?.displayName ?? '语言'}
            </h1>
            <code className="text-muted min-w-0 font-mono text-sm wrap-anywhere">{languageId}</code>
          </div>
        </ObjectPath>
        {language && languages.data && languages.data.length > 1 && (
          <LanguageSwitcher languages={languages.data} current={language.id} />
        )}
      </header>
      {state ?? (language && <PrefixEditor key={language.id} language={language} />)}
    </div>
  );
}
