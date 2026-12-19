import {
  Button,
  ButtonGroup,
  Description,
  Dropdown,
  Header,
  Kbd,
  Label,
  Separator,
} from '@heroui/react';
import {
  ChevronDown,
  CloudUpload,
  FileArchive,
  FileCode2,
  Files,
  FlaskConical,
  History,
  Pencil,
  Plus,
} from 'lucide-react';
import type { RefObject } from 'react';

import { modKey } from '@/lib/use-mod-enter';

type FileActions = {
  busy: boolean;
  canAppend: boolean;
  onAdd: () => void;
  onChooseFiles: () => void;
  onZip: () => void;
};

export function TestDataFileActions({
  empty,
  zipTrigger,
  busy,
  canAppend,
  onAdd,
  onChooseFiles,
  onZip,
}: FileActions & {
  empty: boolean;
  zipTrigger: RefObject<HTMLButtonElement | null>;
}) {
  const size = empty ? 'md' : 'sm';
  const icon = empty ? undefined : '@max-sm:hidden';
  return (
    <div
      className={
        empty
          ? 'grid gap-2 @xl:flex @xl:flex-wrap @xl:justify-center @max-xl:[&>button]:w-full'
          : 'flex flex-wrap items-center gap-1.5 @max-2xl:order-last @max-2xl:w-full'
      }
    >
      <Button
        variant={empty ? 'primary' : 'secondary'}
        size={size}
        isDisabled={!canAppend}
        onPress={onChooseFiles}
      >
        <CloudUpload aria-hidden className={icon} />
        {empty ? '选择文件' : '上传文件对'}
      </Button>
      <Button variant="secondary" size={size} isDisabled={!canAppend} onPress={onAdd}>
        <Pencil aria-hidden className={icon} />
        手写测试点
      </Button>
      <Button ref={zipTrigger} variant="secondary" size={size} isDisabled={busy} onPress={onZip}>
        <FileArchive aria-hidden className={icon} />
        ZIP 导入
      </Button>
    </div>
  );
}

// 编辑文件时给输入、输出留足空间，仍可直接再加一组。
export function TestDataAddMenu({
  trigger,
  busy,
  canAppend,
  hasData,
  onAddNext,
  nextName,
  onAdd,
  onChooseFiles,
  onZip,
}: FileActions & {
  trigger: RefObject<HTMLButtonElement | null>;
  hasData: boolean;
  onAddNext: () => void;
  nextName: string;
}) {
  const shortcut = modKey === '⌘' ? '⇧ ⌘ ↵' : 'Ctrl+Shift+Enter';
  return (
    <ButtonGroup variant="secondary" className="shrink-0 @max-xl:ml-auto">
      <Button
        aria-label={`新增下一组 ${nextName}`}
        aria-keyshortcuts="Meta+Shift+Enter Control+Shift+Enter"
        render={(props) => <button {...props} title={`新增下一组 ${nextName} (${shortcut})`} />}
        isDisabled={!canAppend}
        className="@max-xl:min-w-10 @max-xl:px-2"
        onPress={onAddNext}
      >
        <Plus aria-hidden />
        <span className="@max-sm:hidden">新增下一组</span>
        <span className="font-mono">{nextName}</span>
        <Kbd variant="light" aria-hidden="true" className="hidden text-inherit @3xl:inline-flex">
          <Kbd.Content>{shortcut}</Kbd.Content>
        </Kbd>
      </Button>
      <Dropdown>
        <Button
          ref={trigger}
          isIconOnly
          variant="secondary"
          aria-label="添加数据"
          render={(props) => <button {...props} title="添加数据" />}
          isDisabled={busy}
        >
          <ButtonGroup.Separator />
          <ChevronDown aria-hidden />
        </Button>
        <Dropdown.Popover placement="bottom end" className="w-64 max-w-[calc(100vw-2rem)]">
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
            <Dropdown.Item
              id="upload"
              textValue="上传文件对"
              isDisabled={!canAppend}
              onAction={onChooseFiles}
            >
              <Files aria-hidden />
              <Label>上传文件对</Label>
              <span aria-hidden className="text-muted ml-auto shrink-0 font-mono text-xs">
                .in + .out
              </span>
            </Dropdown.Item>
            <Dropdown.Item id="zip" aria-label="ZIP 导入" textValue="ZIP 导入" onAction={onZip}>
              <FileArchive aria-hidden />
              <Label>ZIP 导入</Label>
              <Description className="ml-auto shrink-0">
                {hasData ? '整份替换' : '整份导入'}
              </Description>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </ButtonGroup>
  );
}

export type DataTool = 'answers' | 'build' | 'jobs';

export function TestDataTools({
  trigger,
  busy,
  reason,
  onOpen,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  busy: boolean;
  reason: string | undefined;
  onOpen: (view: DataTool) => void;
}) {
  return (
    <Dropdown>
      <Button ref={trigger} variant="ghost" size="sm" isDisabled={busy} className="shrink-0">
        程序工具
        <ChevronDown aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end" className="w-72 max-w-[calc(100vw-2rem)]">
        <Dropdown.Menu aria-label="程序工具">
          <Dropdown.Section>
            {reason && <Header className="whitespace-normal">{reason}</Header>}
            <Dropdown.Item
              id="answers"
              textValue="用标程生成答案"
              isDisabled={!!reason}
              onAction={() => onOpen('answers')}
            >
              <FileCode2 aria-hidden />
              <Label>用标程生成答案</Label>
              <span aria-hidden className="text-muted ml-auto shrink-0 font-mono text-xs">
                .in
              </span>
            </Dropdown.Item>
            <Dropdown.Item
              id="build"
              textValue="高级生成与验题"
              isDisabled={!!reason}
              onAction={() => onOpen('build')}
            >
              <FlaskConical aria-hidden />
              <Label>高级生成与验题</Label>
            </Dropdown.Item>
          </Dropdown.Section>
          <Separator />
          <Dropdown.Item id="jobs" textValue="任务记录" onAction={() => onOpen('jobs')}>
            <History aria-hidden />
            <Label>任务记录</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
