import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, FileArchive, Plus, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Text } from '@/components/ui/typography';
import type { AdminProblem, EditTestDataRequest } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { modKey } from '@/lib/use-mod-enter';

import { editTestData, TEST_DATA_EDIT_FILE_MAX_BYTES } from '../api/test-data-files-api';
import {
  createTestDataDraft,
  describeTestDataChanges,
  type DraftTestcase,
  fileExtensions,
  isTestDataDraftDirty,
  testcaseNamePattern,
  type TestDataDraft,
  testDataEditRequest,
  type TestDataSide,
  type TestDataText,
  utf8Size,
} from '../lib/test-data-draft';
import { ConfirmationDialog, formatBytes } from './problem-workbench-dialogs';
import { TestDataArchivePanel } from './test-data-archive-panel';
import { TestDataCasePicker } from './test-data-case-picker';
import { TestDataFilePane } from './test-data-file-pane';

type TestDataDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnAction?: { label: string; onReturn: () => void } | undefined;
  problem: AdminProblem;
  blockedReason: string | undefined;
  refresh: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  isUploading: boolean;
  uploadMessage: string | undefined;
  onUpload: (file: File, baseDigest: string | null) => void;
  onCancelUpload: () => void;
};

const emptyCases: DraftTestcase[] = [];
type Confirmation = 'close' | 'return' | 'discard' | 'reload' | 'public-save';
const publicTestDataImpact =
  '变更生效后，判题将使用新测试数据。指纹变化时旧标定将过期，重新标定前学生无法提交。';

export function TestDataDialog({
  open,
  onOpenChange,
  returnAction,
  problem,
  blockedReason,
  refresh,
  onDirtyChange,
  isUploading,
  uploadMessage,
  onUpload,
  onCancelUpload,
}: TestDataDialogProps) {
  const [view, setView] = useState<'files' | 'zip'>('files');
  const [selectedKey, setSelectedKey] = useState<string>();
  const [side, setSide] = useState<TestDataSide>('input');
  const [filter, setFilter] = useState('');
  const [nameAction, setNameAction] = useState<'add' | 'rename'>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [archive, setArchive] = useState<{ file: File; baseDigest: string | null }>();
  const [status, setStatus] = useState<string>();
  const [validationError, setValidationError] = useState<string>();
  const [draft, setDraft] = useState<TestDataDraft>();
  const nextKey = useRef(0);
  const baseline = useMemo(() => createTestDataDraft(problem.testData), [problem.testData]);
  const current = draft ?? baseline;
  const testcases = current?.testcases ?? emptyCases;
  const selected = testcases.find((item) => item.key === selectedKey) ?? testcases[0];
  const dirty = draft !== undefined;
  const scope = draft && describeTestDataChanges(draft);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const save = useMutation({
    gcTime: 0,
    mutationFn: (request: EditTestDataRequest) => editTestData(problem.id, request),
    onSuccess: async (updated, request) => {
      setStatus(
        updated.digest === request.baseDigest
          ? '已保存。'
          : `已保存 ${updated.testcaseCount} 组测试数据。${
              request.baseDigest === null ? '' : '旧标定已过期，请重新标定。'
            }`,
      );
      if (selected) setSelectedKey(`saved:${selected.name}`);
      await refresh();
      setDraft(undefined);
      save.reset();
    },
  });
  const conflict =
    dirty &&
    (draft.baseDigest !== baseline?.baseDigest ||
      (save.error instanceof ApiError && save.error.code === 'TEST_DATA_CHANGED'));
  const canEdit =
    current !== undefined && blockedReason === undefined && !isUploading && !save.isPending;
  const canSave = canEdit && dirty && testcases.length > 0 && !conflict;
  const archiveBlockedReason = dirty ? '请先保存或放弃在线编辑的修改。' : blockedReason;
  const canImport = archiveBlockedReason === undefined && !isUploading && !save.isPending;
  const savedDigest = problem.testData?.digest ?? null;
  const archiveIsStale = archive !== undefined && archive.baseDigest !== savedDigest;

  function updateCases(update: (cases: DraftTestcase[]) => DraftTestcase[]) {
    setDraft((previous) => {
      const base = previous ?? baseline;
      if (!base) return undefined;
      const next = { ...base, testcases: update(base.testcases) };
      return isTestDataDraftDirty(next) ? next : undefined;
    });
    setStatus(undefined);
    setValidationError(undefined);
  }

  function choose(key: string) {
    setSelectedKey(key);
  }

  function selectArchive(file: File) {
    if (!canImport) return;
    if (problem.visibility === 'PUBLIC') setArchive({ file, baseDigest: savedDigest });
    else onUpload(file, savedDigest);
  }

  function updateText(original: TestDataText, value: string) {
    if (!selected) return;
    updateCases((cases) =>
      cases.map((item) => {
        if (item.key !== selected.key) return item;
        const updated = { ...item };
        if (value === original.text) delete updated[side];
        else updated[side] = { original, text: value };
        return updated;
      }),
    );
  }

  function saveDraft() {
    if (!canSave || !draft) return;
    const request = testDataEditRequest(draft);
    for (const item of request.testcases) {
      for (const [extension, value] of [
        ['in', item.input],
        ['out', item.output],
      ] as const) {
        if (value !== undefined && utf8Size(value) > TEST_DATA_EDIT_FILE_MAX_BYTES) {
          setValidationError(
            `${item.name}.${extension} 超过单文件编辑上限 ${formatBytes(TEST_DATA_EDIT_FILE_MAX_BYTES)}。`,
          );
          return;
        }
      }
    }
    save.mutate(request);
  }

  function requestSave() {
    if (!canSave) return;
    if (problem.visibility === 'PUBLIC') setConfirmation('public-save');
    else saveDraft();
  }

  function resetDraft() {
    setDraft(undefined);
    setValidationError(undefined);
    setStatus(undefined);
    save.reset();
  }

  function close(onExit: () => void = () => onOpenChange(false)) {
    resetDraft();
    setArchive(undefined);
    setView('files');
    setFilter('');
    onExit();
  }

  function requestClose(action: 'close' | 'return' = 'close') {
    if (save.isPending) return;
    if (dirty) setConfirmation(action);
    else close(action === 'return' ? returnAction?.onReturn : undefined);
  }

  function renameOrAdd(name: string) {
    if (nameAction === 'rename' && selected) {
      updateCases((cases) =>
        cases.map((item) => (item.key === selected.key ? { ...item, name } : item)),
      );
    } else {
      const key = `new:${nextKey.current++}`;
      updateCases((cases) => [...cases, { key, name }]);
      choose(key);
      setSide('input');
      setFilter('');
    }
    setNameAction(undefined);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="bg-panel flex h-[calc(100svh-1.5rem)] max-w-[88rem] flex-col gap-0 overflow-hidden p-0 sm:h-[min(92svh,58rem,calc(100svh-3rem))] sm:p-0"
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.shiftKey ||
            view !== 'files' ||
            event.nativeEvent.isComposing ||
            event.altKey ||
            !(event.metaKey || event.ctrlKey) ||
            event.key.toLowerCase() !== 's'
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && !confirmation && !nameAction) requestSave();
        }}
      >
        <DialogHeader className="border-border-soft flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-5 sm:py-3">
          <DialogTitle className="text-xl">测试数据</DialogTitle>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setView(view === 'files' ? 'zip' : 'files')}
            >
              {view === 'files' ? (
                <>
                  <FileArchive aria-hidden="true" />
                  ZIP 导入
                </>
              ) : (
                <>
                  <ArrowLeft aria-hidden="true" />
                  返回文件编辑
                </>
              )}
            </Button>
            <DialogClose
              render={
                <IconButton label="关闭对话框" shape="square">
                  <X aria-hidden="true" />
                </IconButton>
              }
            />
          </div>
        </DialogHeader>
        {returnAction ? (
          <div className="border-border-soft shrink-0 border-b px-3 py-1 sm:px-5">
            <Button
              variant="ghost"
              size="sm"
              disabled={save.isPending || isUploading}
              onClick={() => requestClose('return')}
            >
              <ArrowLeft aria-hidden="true" />
              {returnAction.label}
            </Button>
          </div>
        ) : null}
        {view === 'files' ? (
          <>
            <div className="flex min-h-0 grow flex-col sm:grid sm:grid-cols-[13rem_minmax(0,1fr)] lg:grid-cols-[15rem_minmax(0,1fr)]">
              <TestDataCasePicker
                testcases={testcases}
                selectedKey={selected?.key}
                filter={filter}
                canEdit={canEdit}
                onFilterChange={setFilter}
                onChoose={choose}
                onAdd={() => setNameAction('add')}
                onRename={() => setNameAction('rename')}
                onRemove={() =>
                  updateCases((cases) => cases.filter((item) => item.key !== selected?.key))
                }
              />
              {selected && current ? (
                <Tabs
                  value={side}
                  onValueChange={(value: unknown) => {
                    if (value === 'input' || value === 'output') setSide(value);
                  }}
                  className="min-h-0 grow"
                >
                  <TestDataFilePane
                    problemId={problem.id}
                    baseDigest={current.baseDigest}
                    testcase={selected}
                    side={side}
                    fileTabs={
                      <TabsList
                        aria-label="选择文件"
                        activateOnFocus
                        className="w-full min-w-0 shrink flex-nowrap gap-0 rounded-none border-0 bg-transparent p-0"
                      >
                        {(['input', 'output'] as const).map((fileSide) => {
                          const extension = fileExtensions[fileSide];
                          const name = `${selected.name}.${extension}`;
                          return (
                            <TabsTrigger
                              key={fileSide}
                              value={fileSide}
                              aria-label={name}
                              title={name}
                              className="data-active:border-foreground h-10 min-w-0 shrink justify-start rounded-none border-b-2 border-transparent px-2.5 font-mono text-xs focus-visible:outline-offset-[-2px] data-active:bg-transparent data-active:shadow-none sm:px-3 sm:text-sm"
                            >
                              <span className="flex min-w-0">
                                <span className="truncate">{selected.name}</span>
                                <span className="shrink-0">.{extension}</span>
                              </span>
                            </TabsTrigger>
                          );
                        })}
                      </TabsList>
                    }
                    readOnly={!canEdit}
                    onChange={updateText}
                    onRefresh={() => {
                      if (dirty) setConfirmation('reload');
                      else void refresh();
                    }}
                  />
                </Tabs>
              ) : (
                <div className="bg-surface-subtle min-h-0 grow overflow-y-auto p-4">
                  <AsyncState
                    variant={current ? 'empty' : 'error'}
                    title={current ? '还没有测试点' : '无法读取测试点清单'}
                    action={
                      current && canEdit ? (
                        <Button size="sm" onClick={() => setNameAction('add')}>
                          <Plus aria-hidden="true" />
                          新增测试点
                        </Button>
                      ) : null
                    }
                  >
                    {current
                      ? '新增一组 .in / .out 文件，或用 ZIP 批量导入。'
                      : '请关闭后重新打开测试数据。'}
                  </AsyncState>
                </div>
              )}
            </div>
            <div className="border-border-soft flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t px-3 py-2.5 sm:px-5 sm:py-3">
              <div className="min-w-0 grow basis-36">
                {conflict ? (
                  <Text size="xs" className="text-danger" role="alert">
                    服务器上的测试数据已更新。当前草稿仍保留，可以复制内容，或放弃草稿后加载最新数据。
                  </Text>
                ) : validationError || save.isError ? (
                  <Text size="xs" className="text-danger" role="alert">
                    {validationError ?? apiErrorMessage(save.error, '测试数据保存失败。')}
                  </Text>
                ) : (
                  <Text size="sm" tone="muted" role="status" className="flex items-center gap-2">
                    {dirty && !blockedReason ? (
                      <span
                        aria-hidden="true"
                        className="bg-warning rounded-circle size-2 shrink-0"
                      />
                    ) : null}
                    {blockedReason ??
                      status ??
                      (dirty ? (testcases.length ? scope : '至少保留一组测试点才能保存') : '')}
                  </Text>
                )}
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                {dirty ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={save.isPending}
                    onClick={() => setConfirmation('discard')}
                  >
                    {conflict ? '放弃草稿并刷新' : '放弃修改'}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  className="text-sm"
                  disabled={!canSave}
                  loading={save.isPending}
                  aria-keyshortcuts="Meta+S Control+S"
                  onClick={requestSave}
                >
                  保存修改
                  <kbd aria-hidden="true" className="hidden font-mono text-xs lg:inline">
                    {modKey === '⌘' ? '⌘ S' : 'Ctrl+S'}
                  </kbd>
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="min-h-0 grow overflow-y-auto p-4 sm:p-5">
            <TestDataArchivePanel
              testData={problem.testData}
              blockedReason={archiveBlockedReason}
              isUploading={isUploading}
              uploadMessage={uploadMessage}
              onUpload={selectArchive}
              onCancelUpload={onCancelUpload}
            />
          </div>
        )}
      </DialogContent>
      {nameAction ? (
        <TestcaseNameDialog
          initialName={nameAction === 'rename' ? (selected?.name ?? '') : ''}
          title={nameAction === 'rename' ? '重命名测试点' : '新增测试点'}
          usedNames={testcases
            .filter((item) => nameAction !== 'rename' || item.key !== selected?.key)
            .map((item) => item.name)}
          onClose={() => setNameAction(undefined)}
          onConfirm={renameOrAdd}
        />
      ) : null}
      <ConfirmationDialog
        open={open && archive !== undefined}
        onOpenChange={(next) => {
          if (!next) setArchive(undefined);
        }}
        title="导入公开题目的测试数据"
        description={
          archiveIsStale
            ? '当前测试数据已更新。请取消并核对数据后重新选择 ZIP。'
            : (archiveBlockedReason ??
              `将导入 ${archive?.file.name ?? ''}。${publicTestDataImpact}`)
        }
        confirmLabel="确认导入"
        confirmDisabled={!canImport || archiveIsStale}
        onConfirm={() => {
          if (archive && canImport && !archiveIsStale) onUpload(archive.file, archive.baseDigest);
        }}
      />
      <ConfirmationDialog
        open={confirmation !== undefined}
        onOpenChange={(next) => {
          if (!next) setConfirmation(undefined);
        }}
        title={confirmation === 'public-save' ? '保存公开题目的测试数据' : '放弃测试数据修改'}
        description={
          confirmation === 'public-save'
            ? `${scope ?? ''}。${publicTestDataImpact}`
            : '当前未保存的文件修改将丢失。'
        }
        confirmLabel={confirmation === 'public-save' ? '确认保存' : '放弃修改'}
        onConfirm={async () => {
          if (confirmation === 'public-save') saveDraft();
          else if (confirmation === 'close' || confirmation === 'return')
            close(confirmation === 'return' ? returnAction?.onReturn : undefined);
          else {
            if (conflict || confirmation === 'reload') await refresh();
            resetDraft();
          }
        }}
      />
    </Dialog>
  );
}

function TestcaseNameDialog({
  initialName,
  title,
  usedNames,
  onClose,
  onConfirm,
}: {
  initialName: string;
  title: string;
  usedNames: string[];
  onClose: () => void;
  onConfirm: (name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState(initialName);
  const [attempted, setAttempted] = useState(false);
  const error = !testcaseNamePattern.test(name)
    ? '名称需以英文字母或数字开头，可包含字母、数字、点、下划线或连字符，最多 124 个字符。'
    : usedNames.includes(name)
      ? '此名称已存在。'
      : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setAttempted(true);
            if (!error) onConfirm(name);
          }}
        >
          <label htmlFor={id} className="text-fg-2 text-sm">
            测试点名称
          </label>
          <Input
            id={id}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            placeholder="例如 01"
            maxLength={124}
            aria-invalid={attempted && Boolean(error)}
          />
          {attempted && error ? (
            <Text size="xs" className="text-danger" role="alert">
              {error}
            </Text>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button variant="secondary" />}>取消</DialogClose>
            <Button type="submit">确定</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
