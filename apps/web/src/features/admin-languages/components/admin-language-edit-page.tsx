import { Button, Chip, Modal, Spinner, ToggleButton, Tooltip, Typography } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker } from '@tanstack/react-router';
import { LockKeyhole } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { RequestState } from '@/components/request-state';
import { ObjectPath } from '@/features/admin-navigation/object-path';
import { editorSyntax } from '@/features/languages/language';
import type { AdminLanguageSetting } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import {
  adminLanguageKeys,
  listLanguageSettings,
  updateLanguageSetting,
} from '../api/admin-languages-api';
import { useRedirectWhenSignedOut } from './use-redirect-when-signed-out';

function PrefixEditor({ language }: { language: AdminLanguageSetting }) {
  const [compare, setCompare] = useState(false);
  const headingId = useId();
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
      updateLanguageSetting(language.id, {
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
  const canSave = dirty && draft.trim().length > 0 && !conflict && !save.isPending;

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
    <section aria-labelledby={headingId} className="prefix-editor min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <Typography
            type="h6"
            id={headingId}
            render={({ children, ...props }) => <h2 {...props}>{children}</h2>}
          >
            前缀代码
          </Typography>
          <span className="text-muted text-xs">核心代码题共用</span>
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

      <div className="code-comparison" data-compare={compare}>
        {compare && (
          <CodeBlockEditor
            caption={
              <Typography
                type="body-sm"
                weight="medium"
                className="flex items-center gap-1.5"
                render={({ children, ...props }) => <h3 {...props}>{children}</h3>}
              >
                <LockKeyhole className="text-muted size-3.5" aria-hidden />
                已保存版本
              </Typography>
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
          caption={
            compare ? (
              <Typography
                type="body-sm"
                weight="medium"
                render={({ children, ...props }) => <h3 {...props}>{children}</h3>}
              >
                当前编辑
              </Typography>
            ) : (
              language.displayName
            )
          }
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
      {dirty && !draft.trim() && (
        <Typography type="body-sm" className="text-danger-soft-foreground" role="alert">
          前缀代码不能为空。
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
              <Modal.Heading>保存 {language.displayName} 前缀代码</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              {advanced && (
                <Typography type="body-sm" role="alert" className="text-danger-soft-foreground">
                  其他窗口已修改前缀。请取消后对照最新版本。
                </Typography>
              )}
              <Typography type="body-sm">
                所有核心代码题之后的提交、自测与标定立即使用新前缀，已判完的提交不变。已标定的题目会在公开检查里提示重新标定。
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

export function AdminLanguageEditPage({ languageId }: { languageId: string }) {
  const languages = useQuery({
    queryKey: adminLanguageKeys.all,
    queryFn: ({ signal }) => listLanguageSettings(signal),
  });
  useRedirectWhenSignedOut(languages.error, `/admin/languages/${languageId}`);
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
    <>
      <div className="studio-bar">
        <ObjectPath name={language?.displayName ?? languageId} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 py-6 sm:py-8">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Typography
              type="h3"
              className="wrap-anywhere"
              render={({ children, ...props }) => <h1 {...props}>{children}</h1>}
            >
              {language?.displayName ?? '语言'}
            </Typography>
            <Typography type="body-sm" color="muted" className="mt-1">
              公共前缀会影响这门语言的所有核心代码题。保存后，自测、提交和标定立即使用新代码。
            </Typography>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              className={
                'text-accent-soft-foreground inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
              }
              to="/admin/languages"
            >
              返回语言列表
            </Link>
          </div>
        </header>
        <div className="min-w-0">
          {state ??
            (language && (
              <div className="language-settings">
                <nav className="language-picker min-w-0" aria-label="切换语言">
                  {languages.data?.map((item) => (
                    <Link
                      key={item.id}
                      to="/admin/languages/$languageId"
                      params={{ languageId: item.id }}
                    >
                      {item.displayName}
                      <code>{item.id}</code>
                    </Link>
                  ))}
                </nav>
                <div className="min-w-0">
                  <PrefixEditor key={language.id} language={language} />
                </div>
              </div>
            ))}
        </div>
      </div>
    </>
  );
}
