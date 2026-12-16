import {
  ChevronDown,
  FileArchive,
  FileCode2,
  Files,
  FlaskConical,
  Pencil,
  Plus,
} from 'lucide-react';
import { type RefObject, useRef } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function TestDataAddMenu({
  trigger,
  busy,
  canAppend,
  canGenerate,
  reason,
  hasData,
  onAdd,
  onImport,
  onGenerate,
  onZip,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  busy: boolean;
  canAppend: boolean;
  canGenerate: boolean;
  reason?: string | undefined;
  hasData: boolean;
  onAdd: () => void;
  onImport: (files: File[]) => void;
  onGenerate: (view: 'answers' | 'build') => void;
  onZip: () => void;
}) {
  const files = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={files}
        type="file"
        multiple
        accept=".in,.out"
        aria-label="测试点文件"
        hidden
        disabled={!canAppend}
        onChange={(event) => {
          onImport(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = '';
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button ref={trigger} disabled={busy} size="lg" className="max-sm:ml-auto" />}
        >
          <Plus aria-hidden />
          添加数据
          <ChevronDown aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-60 max-w-(--available-width) [&_[data-slot=dropdown-menu-item]]:min-h-10 [&_[data-slot=dropdown-menu-item]]:gap-2.5 [&_[data-slot=dropdown-menu-item]]:px-3"
        >
          <DropdownMenuItem disabled={!canAppend} onClick={onAdd}>
            <Pencil aria-hidden />
            手写测试点
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canAppend}
            aria-label="上传输入和输出"
            onClick={() => files.current?.click()}
          >
            <Files aria-hidden />
            上传输入和输出
            <span className="text-muted-foreground ml-auto font-mono text-xs">.in .out</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!canGenerate} onClick={() => onGenerate('answers')}>
            <FileCode2 aria-hidden />
            用标程生成答案
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canGenerate} onClick={() => onGenerate('build')}>
            <FlaskConical aria-hidden />
            高级生成与验题
          </DropdownMenuItem>
          {reason ? <p className="text-muted-foreground px-3 pb-1 text-xs">{reason}</p> : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem aria-label="ZIP 导入" onClick={onZip}>
            <FileArchive aria-hidden />
            ZIP 导入
            <span className="text-muted-foreground ml-auto text-xs">
              {hasData ? '整份替换' : '整份导入'}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
