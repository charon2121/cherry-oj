import { Button, Description, Dropdown, Header, Label, Separator } from '@heroui/react';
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
      <Dropdown>
        <Button ref={trigger} isDisabled={busy} size="lg" className="max-sm:ml-auto">
          <Plus aria-hidden />
          添加数据
          <ChevronDown aria-hidden />
        </Button>
        <Dropdown.Popover placement="bottom end" className="w-60 max-w-[calc(100vw-2rem)]">
          <Dropdown.Menu aria-label="添加测试数据">
            <Dropdown.Section>
              <Header>直接添加</Header>
              <Dropdown.Item
                id="manual"
                textValue="手写测试点"
                isDisabled={!canAppend}
                onAction={onAdd}
              >
                <Pencil aria-hidden />
                <Label>手写测试点</Label>
              </Dropdown.Item>
              <Dropdown.Item
                id="upload"
                textValue="上传输入和输出"
                isDisabled={!canAppend}
                onAction={() => files.current?.click()}
              >
                <Files aria-hidden />
                <Label>上传输入和输出</Label>
                <span aria-hidden className="text-muted ml-auto font-mono text-xs">
                  .in + .out
                </span>
              </Dropdown.Item>
            </Dropdown.Section>
            <Separator />
            <Dropdown.Section>
              <Header>程序生成</Header>
              <Dropdown.Item
                id="answers"
                textValue="用标程生成答案"
                isDisabled={!canGenerate}
                onAction={() => onGenerate('answers')}
              >
                <FileCode2 aria-hidden />
                <Label>用标程生成答案</Label>
                <span aria-hidden className="text-muted ml-auto font-mono text-xs">
                  .in
                </span>
              </Dropdown.Item>
              <Dropdown.Item
                id="build"
                textValue="高级生成与验题"
                isDisabled={!canGenerate}
                onAction={() => onGenerate('build')}
              >
                <FlaskConical aria-hidden />
                <Label>高级生成与验题</Label>
                {reason && <Description className="whitespace-normal">{reason}</Description>}
              </Dropdown.Item>
            </Dropdown.Section>
            <Separator />
            <Dropdown.Item id="zip" aria-label="ZIP 导入" textValue="ZIP 导入" onAction={onZip}>
              <FileArchive aria-hidden />
              <Label>ZIP 导入</Label>
              <Description className="ml-auto">{hasData ? '整份替换' : '整份导入'}</Description>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </>
  );
}
