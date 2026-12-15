import { Maximize2, Space, WrapText, X } from 'lucide-react';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { CopyButton } from '@/components/copy-button';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

import { TextEditor, type TextEditorHandle, type TextEditorLanguage } from './text-editor';

type CodeBlockEditorProps = Readonly<{
  caption?: ReactNode;
  copyLabel?: string;
  mode: 'sample' | 'code';
  size?: 'auto' | 'compact';
  value: string;
  onChange: (value: string) => void;
  'aria-label': string;
  dialogTitle?: string;
  language?: TextEditorLanguage;
  readOnly?: boolean;
  placeholder?: string;
  className?: string;
}>;

const editorFrameClasses =
  'bg-background border-input has-[.cm-editor:focus-within]:border-ring rounded-lg flex min-w-0 flex-col border has-[.cm-editor:focus-within]:ring-3 has-[.cm-editor:focus-within]:ring-ring/50';

function CodeBlockEditor({
  caption,
  copyLabel,
  mode,
  size = 'auto',
  value,
  onChange,
  'aria-label': ariaLabel,
  dialogTitle = ariaLabel,
  language = 'plain',
  readOnly = false,
  placeholder,
  className,
}: CodeBlockEditorProps) {
  const editorRef = useRef<TextEditorHandle>(null);
  const inlineSlot = useRef<HTMLDivElement>(null);
  const restoreEditorScroll = useRef<(() => void) | undefined>(undefined);
  // 移动同一挂载点，让对话框内外共享原编辑器的选区、输入状态与撤销历史。
  const [editorHost] = useState(() => {
    const host = document.createElement('div');
    host.className = 'flex min-h-0 min-w-0 flex-1 flex-col';
    return host;
  });
  const [inDialog, setInDialog] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [showWhitespace, setShowWhitespace] = useState(false);

  const attachInline = useCallback(
    (slot: HTMLDivElement | null) => {
      inlineSlot.current = slot;
      if (slot) slot.append(editorHost);
    },
    [editorHost],
  );

  const attachDialog = useCallback(
    (slot: HTMLDivElement | null) => {
      const inline = inlineSlot.current;
      if (!inline) return;
      if (slot) inline.style.minHeight = `${inline.getBoundingClientRect().height}px`;
      else inline.style.removeProperty('min-height');

      (slot ?? inline).append(editorHost);
      restoreEditorScroll.current?.();
      setInDialog(slot !== null);
    },
    [editorHost],
  );

  const captureEditorScroll = () => {
    // 在挂载点移动前读取行锚点，避免重挂或退出动画期间读到被重置的滚动位置。
    restoreEditorScroll.current = editorRef.current?.captureScroll();
  };

  const viewControls =
    mode === 'code' ? (
      <Button
        title={wrap ? '关闭自动换行' : '开启自动换行'}
        aria-pressed={wrap}
        onClick={() => setWrap((enabled) => !enabled)}
        aria-label="自动换行"
        variant="ghost"
        size="icon"
      >
        <WrapText className="size-3.5" aria-hidden="true" />
      </Button>
    ) : (
      <>
        <Button
          aria-pressed={showWhitespace}
          onClick={() => setShowWhitespace((enabled) => !enabled)}
          aria-label="显示空白字符"
          title="显示空白字符"
          variant="ghost"
          size="icon"
        >
          <Space className="size-3.5" aria-hidden="true" />
        </Button>
        {copyLabel ? <CopyButton compact label={copyLabel} value={value} /> : null}
      </>
    );

  return (
    <Dialog onOpenChange={captureEditorScroll}>
      <div data-slot="code-block-editor" className={cn(editorFrameClasses, className)}>
        <div className="flex min-h-9 shrink-0 items-center justify-end gap-1 py-1 pr-2 pl-4">
          {caption === undefined ? null : (
            <div className="text-secondary-foreground min-w-0 flex-1 truncate text-xs font-medium">
              {caption}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-0.5">
            {viewControls}
            <DialogTrigger
              render={
                <Button aria-label="放大编辑" title="放大编辑" variant="ghost" size="icon">
                  <Maximize2 className="size-3.5" aria-hidden="true" />
                </Button>
              }
            />
          </div>
        </div>
        <div ref={attachInline} className="flex min-w-0 flex-1 flex-col" />
      </div>
      <DialogContent
        className="bg-background flex h-[80svh] flex-col gap-0 overflow-hidden p-0 sm:h-[min(78svh,50rem)] sm:max-w-5xl sm:p-0"
        showCloseButton={false}
        initialFocus={(interaction) => {
          if (interaction === 'touch') return true;
          return !editorRef.current?.focus();
        }}
      >
        <DialogHeader className="border-border flex shrink-0 flex-row items-center justify-between gap-2 border-b px-3 py-2 sm:px-5 sm:py-2.5">
          <DialogTitle className="min-w-0 truncate text-base sm:text-lg" title={dialogTitle}>
            {dialogTitle}
          </DialogTitle>
          <div className="flex shrink-0 items-center gap-1 [&_button]:size-8 [&_svg]:size-4">
            {viewControls}
            <DialogClose
              render={
                <Button aria-label="关闭编辑器" title="关闭编辑器" variant="ghost" size="icon-lg">
                  <X aria-hidden="true" />
                </Button>
              }
            />
          </div>
        </DialogHeader>
        <div
          ref={attachDialog}
          className="bg-muted flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        />
      </DialogContent>
      {createPortal(
        <TextEditor
          ref={editorRef}
          appearance="bare"
          mode={mode}
          size={inDialog ? 'expanded' : size}
          showWhitespace={showWhitespace}
          wrap={wrap}
          language={language}
          value={value}
          readOnly={readOnly}
          {...(placeholder === undefined ? {} : { placeholder })}
          aria-label={ariaLabel}
          onChange={onChange}
          className={
            inDialog
              ? 'min-h-0 flex-1'
              : cn('pb-1.5', mode === 'sample' && 'flex flex-1 flex-col [&_.cm-editor]:flex-1')
          }
        />,
        editorHost,
      )}
    </Dialog>
  );
}

export { CodeBlockEditor, type CodeBlockEditorProps };
