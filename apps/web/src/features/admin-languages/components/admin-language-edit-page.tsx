import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker } from '@tanstack/react-router';
import { LockKeyhole } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { RequestState } from '@/components/request-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
        if (canSave && !confirming && !document.querySelector('[role="dialog"][data-open]'))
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
          <h2 id={headingId} className="text-foreground text-base font-semibold">
            前缀代码
          </h2>
          <span className="text-muted-foreground text-xs">核心代码题共用</span>
          {dirty ? (
            <Badge role="status" variant="warning">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
              未保存
            </Badge>
          ) : null}
        </div>
        <Button variant="outline" aria-pressed={compare} onClick={() => setCompare(!compare)}>
          {compare ? '关闭对照' : '对照已保存版本'}
        </Button>
      </div>

      <div className="code-comparison" data-compare={compare}>
        {compare && (
          <CodeBlockEditor
            caption={
              <h3 className="flex items-center gap-1.5">
                <LockKeyhole className="text-muted-foreground size-3.5" aria-hidden />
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
          caption={compare ? <h3>当前编辑</h3> : language.displayName}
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
        <p className="text-emerald-700 dark:text-emerald-400" role="status">
          已保存 {language.displayName} 前缀代码
        </p>
      )}
      {advanced && !save.isError && (
        <p className="text-destructive" role="alert">
          前缀已被其他窗口修改。当前输入仍保留，可以对照已保存版本，复制修改后再重新加载。
        </p>
      )}
      {dirty && !draft.trim() && (
        <p className="text-destructive" role="alert">
          前缀代码不能为空。
        </p>
      )}
      {save.isError ? (
        <p role="alert" className="text-destructive min-w-0 text-sm">
          {apiErrorMessage(save.error, '保存失败，请稍后重试。')}
        </p>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {conflict ? (
          <Button
            variant="outline"
            onClick={() => {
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
            disabled={!dirty || save.isPending}
            onClick={() => setEdit(undefined)}
          >
            还原
          </Button>
        )}
        <Button
          disabled={!canSave}
          aria-keyshortcuts="Meta+S Control+S"
          title="保存（⌘S）"
          onClick={() => setConfirming(true)}
        >
          保存
        </Button>
      </div>

      <Dialog open={confirming} onOpenChange={(open) => !save.isPending && setConfirming(open)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>保存 {language.displayName} 前缀代码</DialogTitle>
            {advanced && (
              <p role="alert" className="text-destructive">
                其他窗口已修改前缀。请取消后对照最新版本。
              </p>
            )}
            <DialogDescription>
              所有核心代码题之后的提交、自测与标定立即使用新前缀，已判完的提交不变。已标定的题目会在公开检查里提示重新标定。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={save.isPending} size="lg" />}>
              取消
            </DialogClose>
            <Button
              disabled={!canSave}
              loading={save.isPending}
              loadingLabel="正在保存…"
              onClick={() => save.mutate()}
              size="lg"
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={blocker.status === 'blocked'}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>离开前确认未保存内容</DialogTitle>
            <DialogDescription>前缀代码的修改尚未保存，离开后会丢失。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => blocker.reset?.()} size="lg">
              留在此页
            </Button>
            <Button variant="destructive" onClick={() => blocker.proceed?.()} size="lg">
              放弃并离开
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
        <Button variant="outline" onClick={() => void languages.refetch()} size="lg">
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
      <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-8 sm:py-8">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">
              {language?.displayName ?? '语言'}
            </h1>
            <div className="text-muted-foreground mt-1 text-sm">
              公共前缀会影响这门语言的所有核心代码题。保存后，自测、提交和标定立即使用新代码。
            </div>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              className={
                'text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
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
