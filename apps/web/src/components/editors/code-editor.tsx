import { Button, cn } from '@heroui/react';
import { useEffect, useRef, useState } from 'react';

import { useTheme } from '@/lib/theme';

import { loadCodeEditor } from './code-editor-loader';
import type { CodeEditorHandle } from './code-editor-runtime';

type CodeEditorSyntax = 'cpp' | 'python' | 'java' | 'plain';

export type CodeEditorProps = Readonly<{
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  className?: string;
  'aria-label'?: string;
  onLoadError?: () => void;
  /** 语法高亮；不认得的语言传 plain（见 features/languages/language.ts 的 editorSyntax）。 */
  syntax?: CodeEditorSyntax;
}>;

/** The caller owns source/draft identity; this adapter owns only the local editor view. */
export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  className,
  'aria-label': ariaLabel = '代码编辑器',
  onLoadError,
  syntax = 'plain',
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<CodeEditorHandle | null>(null);
  const { colorScheme, palette } = useTheme();
  const latest = useRef({ value, onChange, onLoadError, colorScheme, readOnly, ariaLabel, syntax });
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    latest.current = { value, onChange, onLoadError, colorScheme, readOnly, ariaLabel, syntax };
  }, [ariaLabel, colorScheme, onChange, onLoadError, readOnly, syntax, value]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let active = true;
    let ownedView: CodeEditorHandle | null = null;
    void loadCodeEditor()
      .then(async ({ createCodeEditor }) => {
        if (!active) return;
        const current = latest.current;
        const view = await createCodeEditor(
          host,
          current.value,
          (nextValue) => latest.current.onChange(nextValue),
          current,
        );
        if (!active) {
          view.dispose();
          return;
        }
        ownedView = view;
        viewRef.current = view;
        view.setValue(latest.current.value);
        view.updateSettings(latest.current);
        setStatus('ready');
      })
      .catch(() => {
        if (!active) return;
        ownedView?.dispose();
        viewRef.current = null;
        setStatus('error');
        latest.current.onLoadError?.();
      });
    return () => {
      active = false;
      ownedView?.dispose();
      if (viewRef.current === ownedView) viewRef.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    viewRef.current?.setValue(value);
  }, [value]);

  useEffect(() => {
    // Monaco 缓存转换后的颜色。画板预览和取消都要重读，单独调整圆角无需更新。
    viewRef.current?.updateSettings({ colorScheme, readOnly, ariaLabel, syntax });
  }, [
    ariaLabel,
    colorScheme,
    palette.hue,
    palette.lightness,
    palette.chroma,
    palette.base,
    palette.baseHue,
    palette.vibrant,
    readOnly,
    syntax,
  ]);

  return (
    <div
      data-slot="code-editor"
      data-state={status}
      className={cn('bg-background relative flex h-full min-h-0 flex-col', className)}
    >
      {/* Monaco 会填满宿主，焦点线在编辑区内容上方绘制。 */}
      <div
        ref={hostRef}
        data-slot="code-editor-host"
        className="focus-within:after:outline-focus relative isolate min-h-0 flex-1 overflow-hidden after:pointer-events-none after:absolute after:inset-0 after:z-10 focus-within:after:outline-2 focus-within:after:outline-offset-[-2px]"
      />
      {status === 'loading' ? (
        <p
          role="status"
          className="text-muted absolute inset-0 flex items-center justify-center p-4 text-sm"
        >
          正在加载代码编辑器…
        </p>
      ) : null}
      {status === 'error' ? (
        <div className="absolute inset-0 flex flex-col items-start justify-center gap-3 p-4">
          <p role="alert" className="text-default-foreground text-sm">
            代码编辑器未能加载，当前代码仍保留。请检查网络后重试。
          </p>
          <Button
            variant="outline"
            onPress={() => {
              setStatus('loading');
              setAttempt((current) => current + 1);
            }}
            size="lg"
          >
            重新加载编辑器
          </Button>
          <p className="text-muted text-xs">仍无法加载时，请先复制或下载代码，再刷新页面。</p>
          <Button variant="outline" onPress={() => window.location.reload()} size="lg">
            刷新页面重试
          </Button>
        </div>
      ) : null}
      {/* 键盘操作提示仅供屏幕阅读器读取，保持编辑区界面干净。 */}
      <p className="sr-only">Tab 移出编辑器 · Ctrl/Cmd + ] 缩进 · Ctrl/Cmd + F 查找</p>
    </div>
  );
}
