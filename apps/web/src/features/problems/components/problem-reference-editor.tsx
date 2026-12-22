import { Button, Spinner } from '@heroui/react';
import { type KeyboardEvent, useLayoutEffect, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import type { EditorSessions } from '@/components/editors/editor-sessions';
import { editorSyntax } from '@/features/languages/language';
import type { AdminProblem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { referenceSizeError } from '@/lib/source-size';

import { useMaterialSnapshot } from '../hooks/use-package-materials';
import { ConfirmationDialog } from './problem-workbench-dialogs';

type ReferenceDraft = { original: string; text: string };

// 只保留改写过的标程。切回时重新取整份材料，以免覆盖在其他入口保存的方案或限额。
export function useReferenceDrafts(
  problem: AdminProblem,
  languageId: string,
  active: boolean,
  refresh: () => Promise<void>,
  onDirty: (dirty: boolean) => void,
) {
  const [drafts, setDrafts] = useState(() => new Map<string, ReferenceDraft>());
  const [submitted, setSubmitted] = useState<string>();
  const { query, save } = useMaterialSnapshot(problem, active, refresh, removeDraft);
  const snapshot = query.data;
  const item = snapshot?.references.find((ref) => ref.languageId === languageId);
  const original = item?.referenceSource ?? '';
  const draft = drafts.get(languageId);
  const sameVersion = snapshot?.rowVersion === problem.rowVersion;
  const conflict = sameVersion && !!draft && !!item && draft.original !== original;
  const dirty = drafts.size > 0;
  useLayoutEffect(() => onDirty(dirty), [onDirty, dirty]);

  function removeDraft() {
    setDrafts((previous) => {
      const next = new Map(previous);
      next.delete(languageId);
      return next;
    });
  }

  function change(text: string) {
    if (save.isPending) return;
    setSubmitted(undefined);
    const base = draft?.original ?? original;
    if (text === base && !conflict) removeDraft();
    else setDrafts((previous) => new Map(previous).set(languageId, { original: base, text }));
  }

  async function submit() {
    if (!snapshot || !sameVersion || !item || !draft || conflict || save.isPending) return;
    setSubmitted(languageId);
    await save.mutate({
      ...snapshot,
      references: snapshot.references.map((ref) =>
        ref.languageId === languageId ? { ...ref, referenceSource: draft.text || null } : ref,
      ),
    });
  }
  const status = query.isError
    ? apiErrorMessage(query.error, '无法读取标程。')
    : query.isRefreshing || save.isPending
      ? undefined
      : snapshot && !sameVersion
        ? '题目已更新，请重新读取后核对。'
        : snapshot && !item
          ? '材料缺少当前语言，请重新读取。'
          : conflict
            ? '这门语言的标程已在其他位置修改。请备份草稿，再载入最新标程。'
            : undefined;

  return {
    drafts,
    draft,
    text: draft?.text ?? original,
    available: !!item || !!draft,
    readOnly: !item || !sameVersion || save.isPending,
    loading: query.isPending,
    saving: save.isPending,
    error:
      status ??
      (submitted === languageId && save.error
        ? apiErrorMessage(save.error, '保存失败，请重试。')
        : undefined),
    reload:
      status && !conflict
        ? async () => {
            query.refetch();
            if (!sameVersion) await refresh();
          }
        : undefined,
    conflict,
    change,
    discard: () => {
      setSubmitted(undefined);
      removeDraft();
    },
    submit,
  };
}

export function ProblemReferenceEditor({
  id,
  displayName,
  codeMode,
  editable,
  blocked,
  materialsDirty,
  reference,
  sessions,
  canGenerate,
  buildAvailable,
  canCalibrate,
  calibrating,
  onUse,
}: {
  id: string;
  displayName: string;
  codeMode: AdminProblem['codeMode'];
  editable: boolean;
  blocked: boolean;
  materialsDirty: boolean;
  reference: ReturnType<typeof useReferenceDrafts>;
  sessions: EditorSessions;
  canGenerate: boolean;
  buildAvailable: boolean;
  canCalibrate: boolean;
  calibrating: boolean;
  onUse: (target: 'answers' | 'calibration') => void;
}) {
  const [confirm, setConfirm] = useState<'clear' | 'discard'>();
  const cleared = reference.text === '';
  const issue =
    !cleared && !reference.text.trim()
      ? '标程不能仅包含空白。'
      : referenceSizeError(codeMode, reference.text);
  const disabled =
    !editable ||
    blocked ||
    materialsDirty ||
    reference.readOnly ||
    !reference.draft ||
    reference.conflict ||
    !!issue;
  const reusable =
    !reference.draft &&
    !cleared &&
    !issue &&
    !reference.readOnly &&
    !reference.error &&
    !materialsDirty &&
    !blocked;

  function save() {
    if (disabled) return;
    if (cleared) setConfirm('clear');
    else void reference.submit();
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.shiftKey ||
      !(event.metaKey || event.ctrlKey) ||
      event.key.toLowerCase() !== 's'
    )
      return;
    event.preventDefault();
    if (!event.repeat && !event.nativeEvent.isComposing && !confirm) save();
  }

  return (
    <section
      aria-label="标准程序"
      className="grid min-w-0 grid-cols-1 gap-2 text-sm"
      onKeyDownCapture={handleKey}
    >
      {reference.loading && !reference.draft && (
        <p role="status" className="text-muted">
          正在读取标程…
        </p>
      )}
      {reference.available && (
        <CodeBlockEditor
          caption={
            <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
              <span>{codeMode === 'CORE' ? '核心函数或类' : '完整程序'}</span>
              <span role="status" className="text-muted font-normal">
                {!reference.draft && (cleared ? '尚无标程' : '标程已保存')}
              </span>
            </div>
          }
          session={{ sessions, id: 'reference:' + id }}
          mode="code"
          size="compact"
          className="@xl:[&_.cm-editor]:min-h-[clamp(14rem,46svh,36rem)]"
          language={editorSyntax(id)}
          value={reference.text}
          readOnly={!editable || materialsDirty || reference.readOnly}
          aria-label={displayName + ' 标准程序'}
          onChange={reference.change}
        />
      )}
      {(reference.error || issue) && (
        <div role="alert" className="text-danger-soft-foreground flex flex-wrap items-center gap-2">
          {issue ?? reference.error}
          {reference.reload && (
            <Button size="sm" variant="outline" onPress={() => void reference.reload?.()}>
              重新读取
            </Button>
          )}
        </div>
      )}
      {materialsDirty && (
        <p className="text-muted" role="status">
          出题材料有未保存的修改，请先处理后再编辑标程。
        </p>
      )}
      {reference.available && editable && (
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          {blocked && reference.draft && (
            <span className="text-muted mr-auto" role="status">
              请先保存题面和语言。
            </span>
          )}
          {reference.draft && (
            <Button
              variant="ghost"
              isDisabled={reference.saving}
              onPress={() => setConfirm('discard')}
            >
              {reference.conflict ? '载入最新标程' : '放弃修改'}
            </Button>
          )}
          {(reference.draft || reference.saving) && (
            <Button
              variant={cleared && reference.draft ? 'danger-soft' : 'primary'}
              isDisabled={disabled}
              isPending={reference.saving}
              aria-keyshortcuts="Control+S Meta+S"
              onPress={save}
            >
              {reference.saving && <Spinner size="sm" color="current" />}
              {cleared && reference.draft ? '清除标程' : '保存标程'}
            </Button>
          )}
          {reusable && canGenerate && (
            <>
              {!buildAvailable && (
                <span role="status" className="text-muted mr-auto">
                  生成服务暂不可用
                </span>
              )}
              <Button
                variant="outline"
                isDisabled={!buildAvailable}
                onPress={() => onUse('answers')}
              >
                生成答案
              </Button>
            </>
          )}
          {reusable && canCalibrate && (
            <Button variant="outline" isDisabled={calibrating} onPress={() => onUse('calibration')}>
              用于标定
            </Button>
          )}
        </div>
      )}
      <ConfirmationDialog
        open={!!confirm}
        title={confirm === 'clear' ? '清除已保存的标程？' : '放弃标程修改？'}
        description={
          confirm === 'clear'
            ? `清除本题的 ${displayName} 标程，保留现有测试数据和运行限制。`
            : `丢弃当前 ${displayName} 标程草稿，恢复已保存的内容。`
        }
        confirmLabel={confirm === 'clear' ? '清除标程' : '放弃修改'}
        confirmDisabled={confirm === 'clear' && disabled}
        onOpenChange={(open) => {
          if (!open) setConfirm(undefined);
        }}
        onConfirm={() => (confirm === 'clear' ? reference.submit() : reference.discard())}
      />
    </section>
  );
}
