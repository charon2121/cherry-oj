import { Button, cn, Kbd, Toolbar, Tooltip } from '@heroui/react';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { closeHistory } from '@tiptap/pm/history';
import {
  type Editor,
  EditorContent,
  useEditor,
  type UseEditorOptions,
  useEditorState,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Bold, Code, List, ListOrdered, SquareCode } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { markdownEditorClasses } from '@/components/editors/markdown-prose';
import { modKey } from '@/lib/use-mod-enter';

// 长文本所见即所得 Markdown 编辑器：无需模式切换，输入 ## 即成标题、**…** 即粗体、``` 即代码块、- 即列表。
// 底层持久化保持 GFM Markdown，与用户端 SafeMarkdown 共用 markdownProseClasses，保证编辑态与阅读态一致。
//
// 往返保真：内容不变，只会规范化写法（例如表格补齐空格、列表符号统一为 -）。不支持的语法（例如 $…$）
// 按原文保留为普通文本。

type RichMarkdownEditorProps = Readonly<{
  value: string;
  onChange: (value: string) => void;
  /** 无可见标签时的可访问名称，例如"题面"。 */
  'aria-label': string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  renderToolbar?: (controls: ReactNode) => ReactNode;
  initialFocus?: boolean;
  required?: boolean;
}>;

function RichMarkdownEditor({
  value,
  onChange,
  'aria-label': ariaLabel,
  placeholder,
  disabled = false,
  className,
  id,
  renderToolbar,
  initialFocus = false,
  required = false,
}: RichMarkdownEditorProps) {
  const changeRef = useRef(onChange);
  // 最近一次由编辑器自己报告出去的值：外部 value 等于它时不回写，避免光标跳动与输入法中断。
  const reportedRef = useRef(value);

  useEffect(() => {
    changeRef.current = onChange;
  }, [onChange]);

  // 选项只在创建时生成一次。@tiptap/react 每次渲染都按引用比较选项，不同就 setOptions——那会重设
  // 编辑器属性与状态，光标随每次按键重新闪烁。工作台每次输入都会重新渲染，所以选项必须是同一个对象；
  // 内容之后的变化走下面的 setContent，可访问名称等属性走单独的 effect。
  const [options] = useState<UseEditorOptions>(() => ({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        // Markdown 没有下划线语法；保留它会在保存时悄悄丢失。
        underline: false,
        link: { openOnClick: false, autolink: true },
      }),
      TableKit,
      Markdown,
      Placeholder.configure({ placeholder: placeholder ?? '' }),
    ],
    content: value,
    contentType: 'markdown',
    editable: !disabled,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        class: cn(
          markdownEditorClasses,
          'min-h-11 py-1.5 outline-none',
          // 占位文字：只在空文档的第一段显示。
          '[&_p.is-editor-empty:first-child]:before:text-muted [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]',
        ),
      },
    },
    onBlur: ({ editor: current }) => {
      // 快速切换字段或阶段后继续写时，撤销只影响这次输入。
      if (!current.isDestroyed) current.view.dispatch(closeHistory(current.state.tr));
    },
    onUpdate: ({ editor: current }) => {
      const next = current.getMarkdown();
      reportedRef.current = next;
      changeRef.current(next);
    },
  }));
  const editor = useEditor(options);
  // Tiptap 的 autofocus 延后执行，可能把刚移到「收起」或其他输入框的焦点抢回来。
  // 编辑区挂载后只接手一次空闲焦点，后续选择始终由用户决定。
  const pendingFocus = useRef(initialFocus && !disabled);
  useLayoutEffect(() => {
    if (!pendingFocus.current || !editor) return;
    pendingFocus.current = false;
    if (disabled || editor.isDestroyed || document.activeElement !== document.body) return;
    editor.view.dom.focus();
  }, [disabled, editor]);

  useEffect(() => {
    const dom = editor?.view.dom;
    if (!dom) return;
    dom.setAttribute('aria-label', ariaLabel);
    if (required && !disabled) dom.setAttribute('aria-required', 'true');
    else dom.removeAttribute('aria-required');
    if (id === undefined) dom.removeAttribute('id');
    else dom.setAttribute('id', id);
  }, [ariaLabel, disabled, editor, id, required]);

  useEffect(() => {
    if (!editor || value === reportedRef.current) return;
    // 外部改了值（加载服务端最新版本、表单重置）：整体替换，不进入撤销历史。
    reportedRef.current = value;
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
  }, [editor, value]);

  useEffect(() => {
    // setEditable 默认会发出一次 update 事件，那会被当成用户修改；这里关掉它。
    if (editor && editor.isEditable === disabled) editor.setEditable(!disabled, false);
  }, [disabled, editor]);

  return (
    <div
      data-slot="rich-markdown-editor"
      data-disabled={disabled ? '' : undefined}
      className={cn(
        'group/writing relative min-w-0',
        // 留在同一张纸上书写。章节标记位于页边，切换焦点时不挤压正文。
        !disabled &&
          'hover:before:bg-separator-secondary focus-within:before:bg-focus before:pointer-events-none before:absolute before:inset-y-1 before:-start-2 before:w-0.5 before:rounded-full before:transition-colors motion-reduce:before:transition-none @md:before:-start-3 forced-colors:focus-within:outline',
        className,
      )}
    >
      {renderToolbar?.(
        !disabled && editor ? <FormatBar editor={editor} label={ariaLabel} /> : null,
      )}
      <EditorContent editor={editor} className="min-w-0" />
    </div>
  );
}

const formats = [
  {
    name: 'bold',
    shortcut: 'B',
    label: '加粗',
    icon: Bold,
    run: (editor: Editor) => editor.chain().focus().toggleBold().run(),
  },
  {
    name: 'code',
    shortcut: 'E',
    label: '行内代码',
    icon: Code,
    run: (editor: Editor) => editor.chain().focus().toggleCode().run(),
  },
  {
    name: 'codeBlock',
    shortcut: 'Alt+C',
    label: '代码块',
    icon: SquareCode,
    run: (editor: Editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    name: 'bulletList',
    shortcut: 'Shift+8',
    label: '无序列表',
    icon: List,
    run: (editor: Editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    name: 'orderedList',
    shortcut: 'Shift+7',
    label: '有序列表',
    icon: ListOrdered,
    run: (editor: Editor) => editor.chain().focus().toggleOrderedList().run(),
  },
];

function FormatBar({ editor, label }: { editor: Editor; label: string }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => formats.map(({ name }) => current.isActive(name)),
  });
  return (
    <Toolbar aria-label={label + '格式'} className="text-muted flex min-w-0 items-center gap-0.5">
      {formats.map(({ name, label: action, icon: Icon, run, shortcut }, index) => (
        <Tooltip key={name} delay={350}>
          <Button
            aria-label={action}
            aria-keyshortcuts={`${modKey === '⌘' ? 'Meta' : 'Control'}+${shortcut}`}
            aria-pressed={active[index] ?? false}
            variant="ghost"
            size="sm"
            isIconOnly
            className="aria-pressed:bg-accent-soft aria-pressed:text-accent-soft-foreground"
            preventFocusOnPress
            onPress={() => run(editor)}
          >
            <Icon aria-hidden />
          </Button>
          <Tooltip.Content className="flex items-center gap-2">
            {action}
            <Kbd>
              <Kbd.Content>
                {modKey}+{shortcut}
              </Kbd.Content>
            </Kbd>
          </Tooltip.Content>
        </Tooltip>
      ))}
    </Toolbar>
  );
}

export { RichMarkdownEditor, type RichMarkdownEditorProps };
