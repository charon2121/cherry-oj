import { useQuery } from '@tanstack/react-query';
import { Download, Search, Space, WrapText } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Button, buttonVariants } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { TabsContent } from '@/components/ui/tabs';
import { TextEditor, type TextEditorHandle } from '@/components/ui/text-editor';
import { Text } from '@/components/ui/typography';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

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

export function TestDataFilePane({
  problemId,
  baseDigest,
  testcase,
  side,
  fileTabs,
  readOnly,
  onChange,
  onRefresh,
}: {
  problemId: string;
  baseDigest: string | null;
  testcase: DraftTestcase;
  side: TestDataSide;
  fileTabs: ReactNode;
  readOnly: boolean;
  onChange: (original: TestDataText, value: string) => void;
  onRefresh: () => void;
}) {
  const editorRef = useRef<TextEditorHandle>(null);
  const [wrap, setWrap] = useState(false);
  const [showWhitespace, setShowWhitespace] = useState(false);
  const extension = fileExtensions[side];
  const name = `${testcase.name}.${extension}`;
  const edit = testcase[side];
  const source = testcase.source;
  const originalName = source ? `${source.name}.${extension}` : name;
  const size = source?.[side === 'input' ? 'inputBytes' : 'outputBytes'] ?? 0;
  const tooLarge = size > TEST_DATA_EDIT_FILE_MAX_BYTES;
  const remote = useQuery({
    queryKey: testDataFileKey(problemId, baseDigest, originalName),
    enabled: Boolean(source && baseDigest && !tooLarge && !edit),
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      baseDigest
        ? (decodeTestDataText(await getTestDataFile(problemId, originalName, baseDigest, signal)) ??
          null)
        : null,
  });
  const original = edit?.original ?? (source ? remote.data : emptyTestDataFile);
  const value = edit?.text ?? original?.text ?? '';
  const visibleSize = edit ? utf8Size(encodeTestDataText(edit.original, value)) : size;
  const download = source && baseDigest ? testDataFileUrl(problemId, originalName, baseDigest) : '';
  const revisionChanged =
    remote.error instanceof ApiError && remote.error.code === 'TEST_DATA_CHANGED';
  const fileContent = (
    <>
      <div className="bg-surface-subtle min-h-0 min-w-0 grow overflow-auto">
        {original ? (
          <TextEditor
            key={`${testcase.key}:${side}:${baseDigest ?? ''}`}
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
            <AsyncState size="inline" variant="empty" title="此文件无法在线编辑">
              {tooLarge
                ? `文件超过 ${formatBytes(TEST_DATA_EDIT_FILE_MAX_BYTES)}。可下载原文件或用 ZIP 批量导入。`
                : '编码或换行格式无法原样保存。可下载原文件或用 ZIP 批量导入。'}
            </AsyncState>
          </div>
        ) : remote.isError ? (
          <div className="p-4">
            <AsyncState
              size="inline"
              variant="error"
              title="无法读取文件"
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={revisionChanged ? onRefresh : () => void remote.refetch()}
                >
                  {revisionChanged ? '加载最新数据' : '重试'}
                </Button>
              }
            >
              {apiErrorMessage(remote.error, '请稍后重试。')}
            </AsyncState>
          </div>
        ) : (
          <div className="p-4">
            <AsyncState
              size="inline"
              variant="loading"
              title="正在读取文件"
              progressLabel="正在读取文件"
            >
              {null}
            </AsyncState>
          </div>
        )}
      </div>
      <Text
        size="xs"
        tone="muted"
        className={cn(
          'border-border-soft shrink-0 border-t px-3 py-1.5 text-right tabular-nums',
          visibleSize > TEST_DATA_EDIT_FILE_MAX_BYTES && edit && 'text-danger',
        )}
      >
        {formatBytes(visibleSize)}
        {original ? ` · UTF-8${original.bom ? ' BOM' : ''} · ${original.lineEnding}` : ''}
      </Text>
    </>
  );

  return (
    <div className="flex min-h-0 min-w-0 grow flex-col">
      <div className="border-border-soft flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 border-b px-3">
        <div className="min-w-0 grow basis-40">{fileTabs}</div>
        {original || download ? (
          <div className="ml-auto flex shrink-0 items-center gap-0.5 py-1">
            {original ? (
              <>
                <IconButton label="查找" size="sm" onClick={() => editorRef.current?.openSearch()}>
                  <Search aria-hidden="true" />
                </IconButton>
                <IconButton
                  label="显示空白字符"
                  size="sm"
                  aria-pressed={showWhitespace}
                  onClick={() => setShowWhitespace(!showWhitespace)}
                >
                  <Space aria-hidden="true" />
                </IconButton>
                <IconButton
                  label="自动换行"
                  size="sm"
                  aria-pressed={wrap}
                  onClick={() => setWrap(!wrap)}
                >
                  <WrapText aria-hidden="true" />
                </IconButton>
              </>
            ) : null}
            {download ? (
              <a
                href={download}
                download={originalName}
                aria-label="下载原文件"
                title="下载原文件"
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'sm' }),
                  'rounded-circle size-7 p-0',
                )}
              >
                <Download aria-hidden="true" />
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
      {(['input', 'output'] as const).map((panelSide) => (
        <TabsContent
          key={panelSide}
          value={panelSide}
          keepMounted
          className="flex flex-1 flex-col focus-visible:-outline-offset-1 data-hidden:hidden"
        >
          {side === panelSide ? fileContent : null}
        </TabsContent>
      ))}
    </div>
  );
}
