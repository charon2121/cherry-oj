import { useBlocker } from '@tanstack/react-router';
import { ChevronDown, ChevronUp, Download, RotateCcw } from 'lucide-react';
import {
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { CopyButton } from '@/components/copy-button';
import { CodeEditor } from '@/components/editors/code-editor';
import { TextEditor } from '@/components/editors/text-editor';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { editorSyntax, sourceFileName } from '@/features/languages/language';
import type { HistoryLoad } from '@/features/submissions/submission-history-panel';
import { cn } from '@/lib/utils';

import { useCodeDraft } from '../hooks/use-code-draft';
import { useWorkbenchMedia } from '../hooks/use-workbench-media';

export function SourceEditor({
  ref,
  value,
  onChange,
  languageId,
  languageName,
  readOnly = false,
}: {
  ref?: Ref<HTMLDivElement>;
  value: string;
  onChange: (value: string) => void;
  /** 题目的语言：决定语法高亮（认不得时按纯文本）与读屏标签。 */
  languageId: string;
  languageName: string;
  readOnly?: boolean;
}) {
  const touch = useWorkbenchMedia('(pointer: coarse)');
  const syntax = editorSyntax(languageId);
  const label = `${languageName} 代码编辑器`;
  return (
    <div ref={ref} tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {touch ? (
          <TextEditor
            value={value}
            onChange={onChange}
            readOnly={readOnly}
            language={syntax}
            size="fill"
            aria-label={label}
            className="h-full rounded-none border-0"
          />
        ) : (
          <CodeEditor
            value={value}
            onChange={onChange}
            readOnly={readOnly}
            syntax={syntax}
            aria-label={label}
            className="h-full"
          />
        )}
      </div>
    </div>
  );
}

/** 文件、草稿状态与编辑器操作分组，关键操作在窄屏仍保持可达。 */
export function PaneHeader({
  start,
  status,
  children,
}: {
  start?: ReactNode;
  status?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="border-border bg-muted flex min-h-12 shrink-0 items-center gap-1 border-b px-2.5 sm:gap-3 sm:px-4">
      <div className="text-foreground/75 flex min-w-0 flex-1 items-center gap-2 text-xs">
        {start}
      </div>
      {status}
      {children ? (
        <div className="sm:border-border flex shrink-0 items-center gap-0.5 sm:gap-1 sm:border-l sm:pl-2">
          {children}
        </div>
      ) : null}
    </div>
  );
}

export function Pane({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        'bg-background flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
        className,
      )}
    >
      {children}
    </section>
  );
}

export type DraftEditorHandle = {
  showTests: () => void;
  requestLoad: (value: HistoryLoad) => void;
  requestLanguageChange: (languageId: string) => void;
};

function editorFocusTarget(host: HTMLDivElement | null) {
  return (
    host?.querySelector<HTMLElement>(
      'textarea[aria-label], [contenteditable="true"][aria-label]',
    ) ?? host
  );
}

type DraftEditorProps = {
  ref?: Ref<DraftEditorHandle>;
  onSelectLanguage?: (languageId: string) => void;
  onShowCode?: () => void;

  userId: string;
  problemId: string;
  languageId: string;
  /** 语言的显示名，只用于编辑器标签；草稿的身份仍是 userId + problemId + languageId。 */
  languageName: string;
  codeMode: 'ACM' | 'CORE';
  starterCode: string;
  readOnly: boolean;
  compact?: boolean;
  onUnsavedChange?: (unsaved: boolean) => void;
  renderSubmission?: (source: string) => ReactNode;
  /** 编辑区与运行区怎么摆由调用方决定（宽屏是可拖动的上下两栏）；默认上下堆叠。 */
  layout?: (editor: ReactNode, submission: ReactNode, compactTests: boolean) => ReactNode;
  /** 放在工具行左侧的内容（语言与编码模式），与右侧的代码操作同一行。 */
  toolbarStart?: ReactNode;
};

export function DraftEditor({
  readOnly,
  onUnsavedChange,
  renderSubmission,
  ref,
  onSelectLanguage,
  onShowCode,
  toolbarStart,
  languageName,
  codeMode,
  compact = false,
  layout = (editor, submission) => (
    <>
      {editor}
      {submission}
    </>
  ),
  ...identity
}: DraftEditorProps) {
  const draft = useCodeDraft(identity);
  const sourceEditor = useRef<HTMLDivElement>(null);
  const testArea = useRef<HTMLDivElement>(null);
  const backToCode = useRef<HTMLButtonElement>(null);
  const compactFocusPending = useRef(false);
  const [compactTests, setCompactTests] = useState(false);
  const focusSourceOnClose = useRef(false);
  const [pendingLoad, setPendingLoad] = useState<{ value: HistoryLoad; original: string } | null>(
    null,
  );
  const [pendingLanguageId, setPendingLanguageId] = useState<string>();
  useImperativeHandle(ref, () => ({
    showTests() {
      if (compact) setCompactTests(true);
    },
    requestLoad(value) {
      if (
        readOnly ||
        value.userId !== identity.userId ||
        value.source.problemId !== identity.problemId ||
        value.source.languageId !== identity.languageId
      )
        return;
      setPendingLoad({ value, original: draft.value });
    },
    requestLanguageChange(languageId) {
      if (draft.flush()) onSelectLanguage?.(languageId);
      else setPendingLanguageId(languageId);
    },
  }));
  if (readOnly && pendingLoad) setPendingLoad(null);
  const loadChanged =
    pendingLoad !== null && (pendingLoad.original !== draft.value || draft.status === 'conflict');
  const [resetOpen, setResetOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && !draft.flush(),
    enableBeforeUnload: false,
    withResolver: true,
  });
  const dialogFinalFocus = () => {
    if (!focusSourceOnClose.current) return true;
    focusSourceOnClose.current = false;
    return editorFocusTarget(sourceEditor.current);
  };
  const showCode = () => {
    focusSourceOnClose.current = true;
    setCompactTests(false);
    onShowCode?.();
  };
  const changeCompactView = (openTests: boolean) => {
    if (compactTests === openTests) {
      editorFocusTarget(sourceEditor.current)?.focus();
      return;
    }
    compactFocusPending.current = true;
    setCompactTests(openTests);
  };
  useLayoutEffect(() => {
    if (!compactFocusPending.current) return;
    compactFocusPending.current = false;
    if (compactTests) {
      testArea.current?.scrollIntoView({ block: 'start' });
      backToCode.current?.focus({ preventScroll: true });
    } else {
      sourceEditor.current?.parentElement?.scrollIntoView({ block: 'start' });
      editorFocusTarget(sourceEditor.current)?.focus({ preventScroll: true });
    }
  }, [compactTests]);
  useEffect(() => {
    onUnsavedChange?.(draft.hasUnsavedChanges);
    return () => onUnsavedChange?.(false);
  }, [draft.hasUnsavedChanges, onUnsavedChange]);
  const exportSource = () => {
    const url = URL.createObjectURL(new Blob([draft.value], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = sourceFileName(identity.languageId, codeMode);
    link.click();
    URL.revokeObjectURL(url);
  };
  const draftNeedsAttention = draft.status === 'error' || draft.status === 'conflict';
  return (
    <>
      {layout(
        <>
          <PaneHeader
            start={toolbarStart}
            status={
              !draftNeedsAttention ? (
                <span role="status" className="text-foreground/75 min-w-0 truncate text-xs">
                  {draft.message}
                </span>
              ) : null
            }
          >
            <CopyButton compact value={draft.value} label="复制代码" />
            <Button
              onClick={exportSource}
              aria-label="下载代码"
              title="下载代码"
              variant="ghost"
              size="icon"
            >
              <Download className="size-3.5" aria-hidden="true" />
            </Button>
            <Button
              disabled={readOnly}
              onClick={() => setResetOpen(true)}
              aria-label="恢复起始代码"
              title="恢复起始代码"
              variant="ghost"
              size="icon"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
            </Button>
            {compact && renderSubmission ? (
              <Button
                aria-label="转到测试区"
                variant="outline"
                className="gap-1 px-1.5"
                onClick={() => changeCompactView(true)}
              >
                <ChevronDown aria-hidden="true" />
                测试区
              </Button>
            ) : null}
          </PaneHeader>
          {draftNeedsAttention ? (
            <div className="border-border bg-muted flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-3.5 py-1.5">
              <span role="status" className="text-destructive text-xs">
                {draft.message}
              </span>
              {draft.status === 'error' ? (
                <Button variant="outline" onClick={draft.retrySave}>
                  重试保存
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setConflictOpen(true)}>
                  查看恢复副本
                </Button>
              )}
            </div>
          ) : null}
          <SourceEditor
            ref={sourceEditor}
            value={draft.value}
            onChange={draft.setValue}
            languageId={identity.languageId}
            languageName={languageName}
            readOnly={readOnly}
          />
        </>,
        renderSubmission ? (
          <div ref={testArea} className="flex min-h-0 flex-1 flex-col">
            {compact ? (
              <div className="border-border bg-background sticky top-0 z-10 flex min-h-10 shrink-0 items-center justify-between gap-2 border-b px-3">
                <span className="text-secondary-foreground text-sm font-semibold">测试与提交</span>
                <Button ref={backToCode} variant="ghost" onClick={() => changeCompactView(false)}>
                  <ChevronUp aria-hidden="true" />
                  返回代码
                </Button>
              </div>
            ) : null}
            {renderSubmission(draft.value)}
          </div>
        ) : null,
        compact && compactTests,
      )}
      <Dialog
        open={pendingLoad !== null && !readOnly}
        onOpenChange={(open) => {
          if (!open) setPendingLoad(null);
        }}
      >
        <DialogContent finalFocus={dialogFinalFocus}>
          <DialogHeader>
            <DialogTitle>载入历史代码？</DialogTitle>
            <DialogDescription>
              这次提交的代码会替换当前的 {languageName} 草稿。需要备份时，请先取消并复制或下载草稿。
              新提交按题目当前的测试数据判题。
            </DialogDescription>
          </DialogHeader>
          {loadChanged ? (
            <p role="alert" className="text-secondary-foreground text-sm">
              草稿已变化或存在多标签冲突，请取消、处理后重新载入。
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingLoad(null)} size="lg">
              取消
            </Button>
            <Button
              disabled={readOnly || loadChanged}
              onClick={() => {
                if (
                  !pendingLoad ||
                  readOnly ||
                  loadChanged ||
                  pendingLoad.value.userId !== identity.userId
                )
                  return;
                draft.setValue(pendingLoad.value.source.source);
                showCode();
                setPendingLoad(null);
              }}
              size="lg"
            >
              确认载入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>恢复起始代码？</DialogTitle>
            <DialogDescription>
              起始代码会替换当前草稿。需要备份时，请先复制或下载草稿。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetOpen(false)} size="lg">
              取消
            </Button>
            <Button
              disabled={readOnly}
              onClick={() => {
                draft.resetToStarter();
                setResetOpen(false);
              }}
              size="lg"
            >
              确认恢复
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={conflictOpen} onOpenChange={setConflictOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>选择要继续编辑的代码</DialogTitle>
            <DialogDescription>
              另一标签页也修改了草稿。以下副本可复制备份，选择后才会合并到当前草稿。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm">当前编辑内容</p>
              <pre className="bg-muted max-h-40 overflow-auto p-3 font-mono text-xs">
                <code>{draft.value || '（空代码）'}</code>
              </pre>
              <Button
                variant="outline"
                disabled={readOnly}
                onClick={() => {
                  draft.resolveConflict('current');
                  setConflictOpen(false);
                }}
                size="lg"
              >
                保留当前内容
              </Button>
            </div>
            {draft.conflicts.map((copy, index) => (
              <div key={copy.revision} className="space-y-2">
                <p className="text-muted-foreground text-xs">
                  恢复副本 {index + 1} · {new Date(copy.updatedAt).toLocaleString()}
                </p>
                <pre className="bg-muted max-h-40 overflow-auto p-3 font-mono text-xs">
                  <code>{copy.source || '（空代码）'}</code>
                </pre>
                <div className="flex flex-wrap gap-2">
                  <CopyButton value={copy.source} label={`复制恢复副本 ${index + 1}`} />
                  <Button
                    variant="outline"
                    disabled={readOnly}
                    onClick={() => {
                      draft.resolveConflict(copy.revision);
                      setConflictOpen(false);
                    }}
                    size="lg"
                  >
                    使用恢复副本 {index + 1}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={pendingLanguageId !== undefined || blocker.status === 'blocked'}
        onOpenChange={(open) => {
          if (!open) {
            setPendingLanguageId(undefined);
            blocker.reset?.();
          }
        }}
      >
        <DialogContent finalFocus={dialogFinalFocus}>
          <DialogHeader>
            <DialogTitle>代码还未保存到本机</DialogTitle>
            <DialogDescription>
              {pendingLanguageId
                ? `当前的 ${languageName} 草稿还未保存。请返回复制或下载备份。继续切换可能丢失修改。`
                : '请返回复制或下载备份。继续离开可能丢失尚未保存的修改。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (pendingLanguageId) {
                  showCode();
                  setPendingLanguageId(undefined);
                } else blocker.reset?.();
              }}
              size="lg"
            >
              返回编辑
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (pendingLanguageId) {
                  setPendingLanguageId(undefined);
                  onSelectLanguage?.(pendingLanguageId);
                } else blocker.proceed?.();
              }}
              size="lg"
            >
              {pendingLanguageId ? '仍然切换' : '仍然离开'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
