import { Button, buttonVariants, cn, Tabs, Toolbar, Typography } from '@heroui/react';
import { queryOptions, useQueries } from '@tanstack/react-query';
import { Download, Search, Space, WrapText } from 'lucide-react';
import { type ReactNode, type RefObject, useMemo, useState } from 'react';

import type { EditorSessions } from '@/components/editors/editor-sessions';
import { TextEditor, type TextEditorHandle } from '@/components/editors/text-editor';
import { RequestState } from '@/components/request-state';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import {
  getTestDataFile,
  TEST_DATA_EDIT_FILE_MAX_BYTES,
  testDataFileKey,
  testDataFileUrl,
} from '../api/test-data-files-api';
import {
  decodeTestDataText,
  type DraftTestcase,
  emptyTestDataFile,
  encodeTestDataText,
  fileExtensions,
  type TestDataSide,
  type TestDataText,
  utf8Size,
} from '../lib/test-data-draft';
import { formatBytes } from './problem-workbench-dialogs';

// 仅打开当前文件。额外订阅最近访问的三份原文，便于反复核对两组输入输出。
// 离开文件编辑区或指纹改变即释放旧订阅，不把隐藏数据留在全局缓存中。
function useTestDataFile(problemId: string, digest: string | null, name: string, enabled: boolean) {
  const [recent, setRecent] = useState<string[]>([name]);
  if (recent[0] !== name) {
    setRecent([name, ...recent.filter((file) => file !== name).slice(0, 3)]);
  }
  const queries = useMemo(
    () =>
      recent.map((file) =>
        queryOptions({
          queryKey: testDataFileKey(problemId, digest, file),
          enabled: enabled && file === name,
          staleTime: Infinity,
          gcTime: 0,
          queryFn: async ({ signal }) =>
            digest
              ? (decodeTestDataText(await getTestDataFile(problemId, file, digest, signal)) ?? null)
              : null,
        }),
      ),
    [digest, enabled, name, recent, problemId],
  );
  const [remote] = useQueries({ queries });
  if (!remote) throw new Error('缺少当前测试文件');
  return remote;
}

export function TestDataFilePane({
  sessions,
  editorRef,
  problemId,
  baseDigest,
  testcase,
  side,
  fileTabs,
  readOnly,
  onChange,
  onRefresh,
}: {
  sessions: EditorSessions;
  editorRef: RefObject<TextEditorHandle | null>;
  problemId: string;
  baseDigest: string | null;
  testcase: DraftTestcase;
  side: TestDataSide;
  fileTabs: ReactNode;
  readOnly: boolean;
  onChange: (original: TestDataText, value: string) => void;
  onRefresh: () => void;
}) {
  const [wrap, setWrap] = useState(false);
  const [showWhitespace, setShowWhitespace] = useState(false);
  const extension = fileExtensions[side];
  const name = `${testcase.name}.${extension}`;
  const edit = testcase[side];
  const source = testcase.source;
  const originalName = source ? `${source.name}.${extension}` : name;
  const size = source?.[side === 'input' ? 'inputBytes' : 'outputBytes'] ?? 0;
  const tooLarge = size > TEST_DATA_EDIT_FILE_MAX_BYTES;
  const remote = useTestDataFile(
    problemId,
    baseDigest,
    originalName,
    Boolean(source && baseDigest && !tooLarge && !edit),
  );
  const original = edit?.original ?? (source ? remote.data : emptyTestDataFile);
  const value = edit?.text ?? original?.text ?? '';
  const visibleSize = edit ? utf8Size(encodeTestDataText(edit.original, value)) : size;
  const download = source && baseDigest ? testDataFileUrl(problemId, originalName, baseDigest) : '';
  const revisionChanged =
    remote.error instanceof ApiError && remote.error.code === 'TEST_DATA_CHANGED';
  const fileContent = (
    <>
      <div className="min-h-0 min-w-0 grow overflow-auto">
        {original ? (
          <TextEditor
            session={{ sessions, id: `${testcase.key}:${side}:${baseDigest ?? ''}` }}
            ref={editorRef}
            mode="test-data"
            size="expanded"
            appearance="bare"
            aria-label={name}
            className="h-full"
            value={value}
            readOnly={readOnly}
            wrap={wrap}
            showWhitespace={showWhitespace}
            onChange={(text) => onChange(original, text)}
          />
        ) : tooLarge || remote.data === null ? (
          <div className="p-4">
            <RequestState size="inline" variant="empty" title="此文件无法在线编辑">
              {tooLarge
                ? `文件超过 ${formatBytes(TEST_DATA_EDIT_FILE_MAX_BYTES)}。可下载原文件或用 ZIP 批量导入。`
                : '编码或换行格式无法原样保存。可下载原文件或用 ZIP 批量导入。'}
            </RequestState>
          </div>
        ) : remote.isError ? (
          <div className="p-4">
            <RequestState
              size="inline"
              variant="error"
              title="无法读取文件"
              action={
                <Button
                  variant="outline"
                  onPress={revisionChanged ? onRefresh : () => void remote.refetch()}
                >
                  {revisionChanged ? '加载最新数据' : '重试'}
                </Button>
              }
            >
              {apiErrorMessage(remote.error, '请稍后重试。')}
            </RequestState>
          </div>
        ) : (
          <div className="p-4">
            <RequestState
              size="inline"
              variant="loading"
              title="正在读取文件"
              progressLabel="正在读取文件"
            >
              {null}
            </RequestState>
          </div>
        )}
      </div>
      <Typography
        type="body-sm"
        color="muted"
        align="end"
        className={cn(
          'bg-surface-secondary/40 min-w-0 shrink-0 border-t px-3 py-1.5 tabular-nums',
          visibleSize > TEST_DATA_EDIT_FILE_MAX_BYTES && edit && 'text-danger-soft-foreground',
        )}
      >
        {formatBytes(visibleSize)}
        {original ? ` · UTF-8${original.bom ? ' BOM' : ''} · ${original.lineEnding}` : ''}
      </Typography>
    </>
  );

  return (
    <div className="flex min-h-0 min-w-0 grow flex-col">
      <div className="border-border flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 border-b px-3">
        <div className="min-w-0 grow basis-40">{fileTabs}</div>
        {original || download ? (
          <Toolbar
            aria-label="当前文件工具"
            className="text-muted ml-auto flex shrink-0 items-center gap-0.5 py-1"
          >
            {original ? (
              <>
                <Button
                  onPress={() => editorRef.current?.openSearch()}
                  aria-label="查找"
                  render={(props) => <button {...props} title="查找" />}
                  variant="ghost"
                  isIconOnly
                >
                  <Search aria-hidden="true" />
                </Button>
                <Button
                  aria-pressed={showWhitespace}
                  className="aria-pressed:bg-default aria-pressed:text-default-foreground forced-colors:aria-pressed:border-current"
                  onPress={() => setShowWhitespace(!showWhitespace)}
                  aria-label="显示空白字符"
                  render={(props) => <button {...props} title="显示空白字符" />}
                  variant="ghost"
                  isIconOnly
                >
                  <Space aria-hidden="true" />
                </Button>
                <Button
                  aria-pressed={wrap}
                  className="aria-pressed:bg-default aria-pressed:text-default-foreground forced-colors:aria-pressed:border-current"
                  onPress={() => setWrap(!wrap)}
                  aria-label="自动换行"
                  render={(props) => <button {...props} title="自动换行" />}
                  variant="ghost"
                  isIconOnly
                >
                  <WrapText aria-hidden="true" />
                </Button>
              </>
            ) : null}
            {download ? (
              <a
                href={download}
                download={originalName}
                aria-label="下载原文件"
                title="下载原文件"
                className={buttonVariants({ variant: 'ghost', isIconOnly: true })}
              >
                <Download aria-hidden="true" />
              </a>
            ) : null}
          </Toolbar>
        ) : null}
      </div>
      {(['input', 'output'] as const).map((panelSide) => (
        <Tabs.Panel
          key={panelSide}
          id={panelSide}
          render={(props) => <div {...props} tabIndex={original || panelSide !== side ? -1 : 0} />}
          shouldForceMount
          className="mt-0 flex min-h-0 min-w-0 flex-1 flex-col p-0 text-sm focus-visible:-outline-offset-1 data-inert:hidden"
        >
          {side === panelSide ? fileContent : null}
        </Tabs.Panel>
      ))}
    </div>
  );
}
