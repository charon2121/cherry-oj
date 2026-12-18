import { Button, cn, Modal, Toolbar, Tooltip, typographyVariants } from '@heroui/react';
import { FileCode2, Maximize2, Space, WrapText, X } from 'lucide-react';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { CopyButton } from '@/components/copy-button';

import type { EditorSession } from './editor-sessions';
import { TextEditor, type TextEditorHandle, type TextEditorLanguage } from './text-editor';

type CodeBlockEditorProps = Readonly<{
  caption?: ReactNode;
  copyLabel?: string;
  mode: 'sample' | 'code';
  session?: EditorSession;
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

function CodeBlockEditor({
  caption,
  copyLabel,
  mode,
  session,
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
  const isCode = mode === 'code';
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

  const expandButton = useRef<HTMLButtonElement>(null);
  const focusOnOpen = useRef(false);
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
      if (slot && focusOnOpen.current) editorRef.current?.focus();
      // 编辑器本身会随挂载点离开弹窗。待焦点域解除后再回到原工具栏。
      if (!slot) requestAnimationFrame(() => expandButton.current?.focus({ preventScroll: true }));
    },
    [editorHost],
  );

  const [expanded, setExpanded] = useState(false);

  const toggleDialog = (open: boolean) => {
    setExpanded(open);
    // 在挂载点移动前读取行锚点，避免重挂或退出动画期间读到被重置的滚动位置。
    restoreEditorScroll.current = editorRef.current?.captureScroll();
  };

  const viewControls = isCode ? (
    <Tooltip delay={500}>
      <Button
        className="aria-pressed:bg-default aria-pressed:text-default-foreground forced-colors:aria-pressed:border-current"
        aria-pressed={wrap}
        onPress={() => setWrap((enabled) => !enabled)}
        aria-label="自动换行"
        variant="ghost"
        isIconOnly
        size="sm"
      >
        <WrapText aria-hidden="true" />
      </Button>
      <Tooltip.Content>{wrap ? '关闭自动换行' : '开启自动换行'}</Tooltip.Content>
    </Tooltip>
  ) : (
    <>
      <Tooltip delay={500}>
        <Button
          aria-pressed={showWhitespace}
          className="aria-pressed:bg-default aria-pressed:text-default-foreground forced-colors:aria-pressed:border-current"
          onPress={() => setShowWhitespace((enabled) => !enabled)}
          aria-label="显示空白字符"
          variant="ghost"
          isIconOnly
          size="sm"
        >
          <Space aria-hidden="true" />
        </Button>
        <Tooltip.Content>显示空白字符</Tooltip.Content>
      </Tooltip>
      {copyLabel ? <CopyButton compact label={copyLabel} value={value} /> : null}
    </>
  );

  return (
    <>
      <div
        data-slot="code-block-editor"
        data-mode={mode}
        className={cn(
          'bg-surface text-surface-foreground border-border hover:border-foreground/30 has-[.cm-editor:focus-within]:border-focus rounded-field flex min-w-0 flex-col border transition-colors duration-[120ms] motion-reduce:transition-none forced-colors:has-[.cm-editor:focus-within]:outline',
          className,
        )}
      >
        <div
          data-slot="code-block-toolbar"
          className={cn(
            'flex min-h-9 shrink-0 items-center justify-end gap-1 py-1 pr-2 pl-4',
            isCode &&
              'bg-surface-secondary/50 text-muted rounded-t-[inherit] border-b py-1.5 pl-3 sm:pl-4',
          )}
        >
          {caption === undefined ? null : (
            <div
              className={typographyVariants({
                type: 'body-sm',
                weight: isCode ? 'semibold' : 'medium',
                truncate: !isCode,
              }).base({ class: 'min-w-0 flex-1 wrap-anywhere' })}
            >
              {caption}
            </div>
          )}
          <Toolbar
            aria-label={ariaLabel + '工具'}
            className="text-muted flex shrink-0 items-center gap-0.5"
          >
            {viewControls}
            <Tooltip delay={500}>
              <Button
                ref={expandButton}
                aria-haspopup="dialog"
                onPress={(event) => {
                  focusOnOpen.current = event.pointerType !== 'touch';
                  toggleDialog(true);
                }}
                aria-label="放大编辑"
                variant="ghost"
                isIconOnly
                size="sm"
              >
                <Maximize2 aria-hidden="true" />
              </Button>
              <Tooltip.Content>放大编辑</Tooltip.Content>
            </Tooltip>
          </Toolbar>
        </div>
        <div ref={attachInline} className="flex min-w-0 flex-1 flex-col" />
      </div>
      <Modal.Backdrop isOpen={expanded} onOpenChange={toggleDialog}>
        <Modal.Container placement="center" className="max-sm:p-0">
          <Modal.Dialog
            className={cn(
              'bg-surface text-surface-foreground flex flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl sm:p-0',
              isCode
                ? 'h-[min(86dvh,56rem)] max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none'
                : 'h-[80svh] sm:h-[min(78svh,50rem)]',
            )}
          >
            <Modal.Header className="border-border bg-surface-secondary/50 text-muted flex shrink-0 flex-row items-center gap-2 border-b px-3 py-2 sm:px-5 sm:py-2.5">
              {isCode && <FileCode2 className="size-4 shrink-0" aria-hidden />}
              <Modal.Heading
                className="text-foreground min-w-0 flex-1 truncate text-left"
                title={dialogTitle}
              >
                {dialogTitle}
              </Modal.Heading>
              <Toolbar aria-label={ariaLabel + '工具'} className="flex shrink-0 items-center gap-1">
                {viewControls}
                <Tooltip delay={500}>
                  <Button
                    onPress={() => toggleDialog(false)}
                    aria-label="关闭编辑器"
                    size="sm"
                    variant="ghost"
                    isIconOnly
                  >
                    <X aria-hidden="true" />
                  </Button>
                  <Tooltip.Content>关闭编辑器</Tooltip.Content>
                </Tooltip>
              </Toolbar>
            </Modal.Header>
            <div
              ref={attachDialog}
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            />
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
      {createPortal(
        <TextEditor
          ref={editorRef}
          session={session}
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
              : cn(
                  isCode
                    ? '[&_.cm-scroller]:rounded-b-field'
                    : 'flex flex-1 flex-col pb-1.5 [&_.cm-editor]:flex-1',
                  isCode && size === 'auto' && 'flex flex-1 flex-col [&_.cm-editor]:grow',
                )
          }
        />,
        editorHost,
      )}
    </>
  );
}

export { CodeBlockEditor, type CodeBlockEditorProps };
