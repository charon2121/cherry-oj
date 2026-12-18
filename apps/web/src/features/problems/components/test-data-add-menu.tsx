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
import type { RefObject } from 'react';

export function TestDataAddMenu({
  trigger,
  variant,
  hasDirectActions,
  editing,
  busy,
  canAppend,
  canGenerate,
  reason,
  hasData,
  onAdd,
  onChooseFiles,
  onGenerate,
  onZip,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  variant: 'primary' | 'secondary';
  hasDirectActions: boolean;
  editing: boolean;
  busy: boolean;
  canAppend: boolean;
  canGenerate: boolean;
  reason?: string | undefined;
  hasData: boolean;
  onAdd: () => void;
  onChooseFiles: () => void;
  onGenerate: (view: 'answers' | 'build') => void;
  onZip: () => void;
}) {
  const label = hasDirectActions ? '更多添加方式' : '添加数据';
  const zip = (
    <Dropdown.Item id="zip" aria-label="ZIP 导入" textValue="ZIP 导入" onAction={onZip}>
      <FileArchive aria-hidden />
      <Label>ZIP 导入</Label>
      <Description className="ml-auto shrink-0">{hasData ? '整份替换' : '整份导入'}</Description>
    </Dropdown.Item>
  );
  const build = (
    <Dropdown.Item
      id="build"
      textValue="高级生成与验题"
      isDisabled={!canGenerate}
      onAction={() => onGenerate('build')}
    >
      <FlaskConical aria-hidden />
      <Label>高级生成与验题</Label>
    </Dropdown.Item>
  );
  return (
    <Dropdown>
      <Button
        ref={trigger}
        variant={hasDirectActions ? 'ghost' : variant}
        aria-label={label}
        render={(props) => <button {...props} title={label} />}
        isDisabled={busy}
        className="shrink-0 @max-xl:ml-auto"
      >
        {!hasDirectActions && <Plus aria-hidden />}
        <span className={editing ? '@max-xl:hidden' : undefined}>{label}</span>
        <ChevronDown aria-hidden className={editing ? '@max-xl:hidden' : undefined} />
      </Button>
      <Dropdown.Popover placement="bottom end" className="w-72 max-w-[calc(100vw-2rem)]">
        {hasDirectActions ? (
          <Dropdown.Menu aria-label={label}>
            {zip}
            {reason ? (
              <Dropdown.Section>
                <Header className="text-warning-soft-foreground text-sm whitespace-normal">
                  {reason}
                </Header>
                {build}
              </Dropdown.Section>
            ) : (
              build
            )}
          </Dropdown.Menu>
        ) : (
          <Dropdown.Menu aria-label="添加测试数据">
            <Dropdown.Item
              id="manual"
              textValue="手写测试点"
              isDisabled={!canAppend}
              onAction={onAdd}
            >
              <Pencil aria-hidden />
              <Label>手写测试点</Label>
            </Dropdown.Item>
            <Separator />
            <Dropdown.Section>
              <Header>文件导入</Header>
              <Dropdown.Item
                id="upload"
                textValue="上传文件对"
                isDisabled={!canAppend}
                onAction={onChooseFiles}
              >
                <Files aria-hidden />
                <Label>上传文件对</Label>
                <span
                  aria-hidden
                  className="text-muted ml-auto shrink-0 font-mono text-xs whitespace-nowrap"
                >
                  .in + .out
                </span>
              </Dropdown.Item>
              {zip}
            </Dropdown.Section>
            <Separator />
            <Dropdown.Section>
              <Header>
                程序生成
                {reason && (
                  <span className="text-warning-soft-foreground mt-1 block text-sm font-normal whitespace-normal">
                    {reason}
                  </span>
                )}
              </Header>
              <Dropdown.Item
                id="answers"
                textValue="用标程生成答案"
                isDisabled={!canGenerate}
                onAction={() => onGenerate('answers')}
              >
                <FileCode2 aria-hidden />
                <Label>用标程生成答案</Label>
                <span aria-hidden className="text-muted ml-auto shrink-0 font-mono text-xs">
                  .in
                </span>
              </Dropdown.Item>
              {build}
            </Dropdown.Section>
          </Dropdown.Menu>
        )}
      </Dropdown.Popover>
    </Dropdown>
  );
}
