import {
  Button,
  Form,
  Input,
  Kbd,
  Label,
  Modal,
  Spinner,
  Tabs,
  Typography,
  typographyVariants,
} from '@heroui/react';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { EditorSessions } from '@/components/editors/editor-sessions';
import type { TextEditorHandle } from '@/components/editors/text-editor';
import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
import type { AdminProblem, AnswerCases, EditTestDataRequest } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { modKey } from '@/lib/use-mod-enter';

import { editTestData, TEST_DATA_EDIT_FILE_MAX_BYTES } from '../api/test-data-files-api';
import {
  type AnswerDraft,
  appendAnswerInputs,
  newAnswerDraft,
  readAnswerFiles,
} from '../lib/answer-plan';
import {
  createTestDataDraft,
  describeTestDataChanges,
  type DraftTestcase,
  fileExtensions,
  isTestDataDraftDirty,
  maxTestcases,
  nextTestcaseName,
  testcaseNamePattern,
  type TestDataDraft,
  testDataEditRequest,
  type TestDataSide,
  type TestDataText,
  utf8Size,
} from '../lib/test-data-draft';
import { appendTestDataFiles } from '../lib/test-data-import';
import { ConfirmationDialog, formatBytes } from './problem-workbench-dialogs';
import { TestDataAddMenu } from './test-data-add-menu';
import { TestDataArchivePanel } from './test-data-archive-panel';
import { TestDataCasePicker } from './test-data-case-picker';
import { type FileListPosition, TestDataFileList } from './test-data-file-list';
import { TestDataFilePane } from './test-data-file-pane';

export type TestDataActivity = 'reading' | 'saving';

type TestDataPanelProps = {
  open: boolean;
  onActivityChange: (activity: TestDataActivity | undefined) => void;
  returnAction?: { label: string; onReturn: () => void } | undefined;
  problem: AdminProblem;
  blockedReason: string | undefined;
  refresh: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  isUploading: boolean;
  uploadMessage: string | undefined;
  onUpload: (file: File, baseDigest: string | null) => void;
  onCancelUpload: () => void;
  uploadedDigest: string | undefined;
  answerDraft: AnswerDraft | undefined;
  onGenerate: (view: 'answers' | 'build', draft?: AnswerDraft) => void;
  onCalibrate: () => void;
};

const emptyCases: DraftTestcase[] = [];
type Confirmation = 'discard' | 'reload' | 'public-save';
const publicTestDataImpact =
  '变更生效后，判题将使用新测试数据。指纹变化时旧标定将过期，重新标定前无法提交代码。';

function focusTestcaseName(node: HTMLInputElement | null) {
  node?.focus({ preventScroll: true });
  node?.select();
}

export function TestDataPanel({
  open,
  onActivityChange,
  returnAction,
  problem,
  blockedReason,
  refresh,
  onDirtyChange,
  isUploading,
  uploadMessage,
  onUpload,
  onCancelUpload,
  uploadedDigest,
  answerDraft,
  onGenerate,
  onCalibrate,
}: TestDataPanelProps) {
  const [zip, setZip] = useState<'select' | 'upload'>();
  const [reading, setReading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [side, setSide] = useState<TestDataSide>('input');
  const [filter, setFilter] = useState('');
  const [nameAction, setNameAction] = useState<'add' | DraftTestcase>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [archive, setArchive] = useState<{ file: File; baseDigest: string | null }>();
  const [saved, setSaved] = useState<{ digest: string; message: string }>();
  const status = saved && saved.digest === problem.testData?.digest ? saved.message : undefined;
  const [validationError, setValidationError] = useState<string>();
  const [draft, setDraft] = useState<TestDataDraft>();
  const [pendingInputs, setPendingInputs] = useState<AnswerCases>([]);
  const listPosition = useRef<FileListPosition>({ offset: 0 });
  const resumeAddMenu = useRef(false);
  const nextKey = useRef(0);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const chooseZip = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const selectedTab = useRef<HTMLDivElement>(null);
  const editorRef = useRef<TextEditorHandle>(null);
  const [sessions, setSessions] = useState(() => new EditorSessions());
  const [removed, setRemoved] = useState<{ item: DraftTestcase; position: number }>();
  const baseline = useMemo(() => createTestDataDraft(problem.testData), [problem.testData]);
  const current = draft ?? baseline;
  const testcases = current?.testcases ?? emptyCases;
  const selected = testcases.find((item) => item.key === selectedKey);
  const dirty = draft !== undefined;
  const scope = draft && describeTestDataChanges(draft);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const save = useMutation({
    gcTime: 0,
    mutationFn: (request: EditTestDataRequest) => editTestData(problem.id, request),
    onSuccess: async (updated, request) => {
      setSaved({
        digest: updated.digest,
        message:
          updated.digest === request.baseDigest
            ? '已保存。'
            : `已保存 ${updated.testcaseCount} 组测试数据。${
                request.baseDigest === null ? '' : '旧标定已过期，请重新标定。'
              }`,
      });
      await refresh();
      if (selected) setSelectedKey(`saved:${selected.name}`);
      setRemoved(undefined);
      setDraft(undefined);
      save.reset();
    },
  });
  const conflict =
    dirty &&
    (draft.baseDigest !== baseline?.baseDigest ||
      (save.error instanceof ApiError && save.error.code === 'TEST_DATA_CHANGED'));
  const activity = reading ? 'reading' : save.isPending ? 'saving' : undefined;
  const busy = isUploading || !!activity;
  useEffect(() => onActivityChange(activity), [activity, onActivityChange]);
  // 本地添加与编辑不会改动线上数据。提交或导入 ZIP 时才依赖题目已保存。
  const canEdit = current !== undefined && problem.status === 'ACTIVE' && !busy;
  const canSave = canEdit && !blockedReason && dirty && testcases.length > 0 && !conflict;
  const archiveBlockedReason = dirty ? '请先保存或放弃在线编辑的修改。' : blockedReason;
  const canImport = !archiveBlockedReason && !busy;
  const savedDigest = problem.testData?.digest ?? null;
  const archiveIsStale = archive !== undefined && archive.baseDigest !== savedDigest;
  const emptyOutputs = testcases.filter((item) => !item.source && !item.output).length;
  const imported =
    zip === 'upload' && !!problem.testData && uploadedDigest === savedDigest && !isUploading;
  const allowGeneration = problem.visibility === 'PRIVATE' && problem.status === 'ACTIVE';
  const generationBlock = !allowGeneration
    ? '仅在用的私有题可生成数据。'
    : dirty
      ? archiveBlockedReason
      : undefined;
  const view = zip ? 'zip' : selected ? 'editor' : 'list';

  // 文件编辑区切出后会卸载。仅当上次焦点在这份文件内，才恢复输入，避免抢走列表或工具栏焦点。
  const resumeFile = useRef<string | null>(null);
  const fileId = selected && !zip ? `${selected.key}:${side}` : null;
  useEffect(() => {
    if (!open || !fileId || resumeFile.current !== fileId) return;
    const focused = document.activeElement;
    if (focused === document.body || focused?.closest('.studio-steps [aria-current]')) {
      editorRef.current?.focus();
    }
  }, [open, fileId]);

  const lastView = useRef(view);
  useLayoutEffect(() => {
    const returning = open && resumeAddMenu.current;
    if (lastView.current === view && !returning) return;
    lastView.current = view;
    if (!open) return;
    resumeAddMenu.current = false;
    const target = returning
      ? addTrigger.current
      : view === 'zip'
        ? chooseZip.current
        : view === 'editor'
          ? selectedTab.current
          : addTrigger.current;
    const destination = target && !target.matches(':disabled') ? target : backButton.current;
    if (returning || view === 'zip') {
      // 等待菜单或工具关闭，避免焦点被上一层入口抢走。
      const frame = window.requestAnimationFrame(() => destination?.focus());
      return () => window.cancelAnimationFrame(frame);
    }
    destination?.focus();
  }, [view, open]);

  async function importFiles(files: File[]) {
    if (!files.length || !canEdit || !current) return;
    setReading(true);
    setValidationError(undefined);
    try {
      if (allowGeneration && files.every((file) => file.name.endsWith('.in'))) {
        const added = await readAnswerFiles(files, pendingInputs);
        setPendingInputs([...pendingInputs, ...added]);
        setSelectedKey(undefined);
        return;
      }
      const next = await appendTestDataFiles(current, files, nextKey.current);
      listPosition.current = { index: current.testcases.length };
      nextKey.current += next.testcases.length - current.testcases.length;
      setDraft(next);
      setSaved(undefined);
      setRemoved(undefined);
      setSelectedKey(undefined);
      setFilter('');
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : '文件读取失败，请重新选择。');
    } finally {
      setReading(false);
    }
  }

  function openGenerator(next: 'answers' | 'build', inputs?: AnswerCases) {
    if (generationBlock || busy) return;
    let draft: AnswerDraft | undefined;
    if (inputs) {
      try {
        const base = answerDraft ?? newAnswerDraft(problem.allowedLanguages[0]?.id ?? '');
        draft = appendAnswerInputs(base, inputs);
      } catch (error) {
        setValidationError(error instanceof Error ? error.message : '无法添加到标程草稿。');
        return;
      }
      setPendingInputs([]);
      setValidationError(undefined);
    }
    resumeAddMenu.current = next === 'answers';
    onGenerate(next, draft);
  }

  function updateCases(update: (cases: DraftTestcase[]) => DraftTestcase[]) {
    setDraft((previous) => {
      const base = previous ?? baseline;
      if (!base) return undefined;
      const next = { ...base, testcases: update(base.testcases) };
      return isTestDataDraftDirty(next) ? next : undefined;
    });
    setRemoved(undefined);
    setSaved(undefined);
    setValidationError(undefined);
  }

  function remove(item: DraftTestcase) {
    const position = testcases.indexOf(item);
    updateCases((cases) => cases.filter((c) => c.key !== item.key));
    setRemoved({ item, position });
    if (selected) setSelectedKey((testcases[position + 1] ?? testcases[position - 1])?.key);
  }

  function startUpload(file: File, baseDigest: string | null) {
    setRemoved(undefined);
    setSaved(undefined);
    setValidationError(undefined);
    setZip('upload');
    onUpload(file, baseDigest);
  }

  function selectArchive(file: File) {
    if (!canImport) return;
    if (problem.testData || problem.visibility === 'PUBLIC')
      setArchive({ file, baseDigest: savedDigest });
    else startUpload(file, savedDigest);
  }

  function updateText(original: TestDataText, value: string) {
    if (!selected) return;
    updateCases((cases) =>
      cases.map((item) => {
        if (item.key !== selected.key) return item;
        const updated = { ...item };
        if (item.source && value === original.text) delete updated[side];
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
    setSessions(new EditorSessions());
    setRemoved(undefined);
    setDraft(undefined);
    setValidationError(undefined);
    setSaved(undefined);
    save.reset();
  }

  function renameOrAdd(name: string) {
    if (!canEdit || !nameAction) return;
    if (nameAction !== 'add') {
      updateCases((cases) =>
        cases.map((item) => (item.key === nameAction.key ? { ...item, name } : item)),
      );
    } else {
      const key = `new:${nextKey.current++}`;
      updateCases((cases) => [...cases, { key, name }]);
      setSelectedKey(key);
      setSide('input');
      window.requestAnimationFrame(() => editorRef.current?.focus());
    }
    setFilter('');
    setNameAction(undefined);
  }

  const saveFromKeyboard = useEffectEvent(requestSave);
  useEffect(() => {
    if (!open || zip) return;
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.shiftKey ||
        event.isComposing ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 's'
      )
        return;
      event.preventDefault();
      if (
        event.repeat ||
        document.querySelector(
          '[role="dialog"][data-open], [role="alertdialog"][data-open], dialog[open]',
        )
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="menu"], [role="listbox"]')
      )
        return;
      saveFromKeyboard();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, zip]);

  return (
    <section
      aria-label="测试数据"
      hidden={!open}
      onFocusCapture={({ target }) => {
        resumeFile.current =
          target.matches('[role="textbox"]') && target.closest('[data-slot="text-editor"]')
            ? fileId
            : null;
      }}
      className="studio-panel @container grid min-w-0 gap-4 pb-8"
    >
      {open && (
        <>
          <header className="flex min-w-0 flex-wrap items-center gap-2">
            {(zip && !imported) || (!zip && selected) ? (
              <Button
                ref={backButton}
                variant="outline"
                isDisabled={busy}
                onPress={() => {
                  if (zip) setZip(undefined);
                  else setSelectedKey(undefined);
                }}
              >
                <ArrowLeft aria-hidden /> {zip && selected ? '返回文件编辑' : '返回文件列表'}
              </Button>
            ) : null}
            <h2
              className={typographyVariants({ type: 'h6' }).base({
                class: selected && !zip ? 'sr-only' : undefined,
              })}
            >
              {zip ? 'ZIP 导入' : '测试数据'}
            </h2>
            {!zip && !selected && !dirty && current && problem.testData && (
              <span className="text-muted text-sm tabular-nums">
                {testcases.length} 组 · {formatBytes(problem.testData.totalBytes)}
              </span>
            )}
            {returnAction ? (
              <Button variant="ghost" isDisabled={busy} onPress={returnAction.onReturn}>
                <ArrowLeft aria-hidden />
                {returnAction.label}
              </Button>
            ) : null}
            {!zip && (
              <>
                {!selected && (testcases.length > 0 || filter) ? (
                  <SearchInput
                    aria-label="筛选测试点"
                    placeholder="筛选测试点"
                    containerClassName="ml-auto max-sm:order-last max-sm:w-full sm:w-52"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                ) : (
                  <span className="grow" />
                )}
                {answerDraft && !generationBlock && (
                  <Button
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => openGenerator('answers')}
                  >
                    继续编辑标程
                  </Button>
                )}
                <TestDataAddMenu
                  trigger={addTrigger}
                  busy={busy}
                  canAppend={canEdit && testcases.length < maxTestcases}
                  canGenerate={!generationBlock && !busy}
                  reason={generationBlock}
                  hasData={!!problem.testData}
                  onAdd={() => setNameAction('add')}
                  onImport={(files) => void importFiles(files)}
                  onZip={() => setZip('select')}
                  onGenerate={(next) =>
                    openGenerator(
                      next,
                      next === 'answers' && pendingInputs.length ? pendingInputs : undefined,
                    )
                  }
                />
              </>
            )}
          </header>
          {!zip ? (
            <>
              {reading && (
                <p role="status" className="text-muted text-sm">
                  正在读取测试点文件…
                </p>
              )}
              {!current ? (
                <RequestState
                  variant="error"
                  title="无法读取测试点清单"
                  action={
                    <Button variant="outline" onPress={() => void refresh()}>
                      重试
                    </Button>
                  }
                >
                  请刷新题目后重试。
                </RequestState>
              ) : selected ? (
                <div className="bg-surface text-surface-foreground flex h-[max(18rem,calc(100dvh-24rem))] min-w-0 flex-col overflow-hidden rounded-xl border @2xl:grid @2xl:h-[max(23rem,calc(100dvh-20rem))] @2xl:grid-cols-[13rem_minmax(0,1fr)] @4xl:grid-cols-[15rem_minmax(0,1fr)]">
                  <TestDataCasePicker
                    testcases={testcases}
                    selectedKey={selected.key}
                    filter={filter}
                    canEdit={canEdit}
                    onFilterChange={setFilter}
                    onChoose={setSelectedKey}
                    onRename={() => setNameAction(selected)}
                    onRemove={() => remove(selected)}
                  />
                  <Tabs
                    selectedKey={side}
                    onSelectionChange={(value: unknown) => {
                      if (value === 'input' || value === 'output') setSide(value);
                    }}
                    className="min-h-0 min-w-0 flex-1"
                  >
                    <TestDataFilePane
                      sessions={sessions}
                      editorRef={editorRef}
                      problemId={problem.id}
                      baseDigest={current.baseDigest}
                      testcase={selected}
                      side={side}
                      fileTabs={
                        <Tabs.ListContainer className="max-w-full shrink-0">
                          <Tabs.List aria-label="选择文件" className="w-full">
                            {(['input', 'output'] as const).map((fileSide) => {
                              const extension = fileExtensions[fileSide];
                              const name = `${selected.name}.${extension}`;
                              return (
                                <Tabs.Tab
                                  key={fileSide}
                                  ref={fileSide === side ? selectedTab : undefined}
                                  id={fileSide}
                                  aria-label={name}
                                  className="w-auto min-w-0 shrink justify-start px-2 font-mono focus-visible:outline-offset-[-2px] sm:px-3"
                                >
                                  <span className="flex min-w-0">
                                    <span className="truncate">{selected.name}</span>
                                    <span className="shrink-0">.{extension}</span>
                                  </span>
                                  <Tabs.Indicator />
                                </Tabs.Tab>
                              );
                            })}
                          </Tabs.List>
                        </Tabs.ListContainer>
                      }
                      readOnly={!canEdit}
                      onChange={updateText}
                      onRefresh={() => {
                        if (dirty) setConfirmation('reload');
                        else void refresh();
                      }}
                    />
                  </Tabs>
                </div>
              ) : (
                <TestDataFileList
                  testcases={testcases}
                  positionRef={listPosition}
                  allowGeneration={allowGeneration}
                  inputs={pendingInputs}
                  generationBlock={generationBlock}
                  onGenerate={() => openGenerator('answers', pendingInputs)}
                  onCancelInputs={() => {
                    setPendingInputs([]);
                    setValidationError(undefined);
                  }}
                  filter={filter}
                  canEdit={canEdit}
                  onOpen={(item, fileSide) => {
                    setSelectedKey(item.key);
                    setSide(fileSide);
                  }}
                  onRename={setNameAction}
                  onRemove={remove}
                  onImport={(files) => void importFiles(files)}
                />
              )}
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="min-w-0 grow basis-36">
                  {conflict ? (
                    <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
                      服务器上的测试数据已更新。当前草稿仍保留，可以复制内容，或放弃草稿后加载最新数据。
                    </p>
                  ) : validationError || save.isError ? (
                    <p role="alert" className="text-danger-soft-foreground min-w-0 text-sm">
                      {validationError ?? apiErrorMessage(save.error, '测试数据保存失败。')}
                    </p>
                  ) : (
                    <p role="status" className="text-muted min-w-0 text-sm wrap-anywhere">
                      {(dirty ? blockedReason : undefined) ??
                        status ??
                        (dirty ? (testcases.length ? scope : '至少保留一组测试点才能保存') : '')}
                    </p>
                  )}
                </div>
                {emptyOutputs > 0 && (
                  <Typography type="body-sm" className="text-warning-soft-foreground min-w-0">
                    {emptyOutputs} 组未填输出。留空会保存为空文件，不会自动生成答案。
                  </Typography>
                )}
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  {removed && canEdit && (
                    <Button
                      variant="outline"
                      onPress={() =>
                        updateCases((cases) => cases.toSpliced(removed.position, 0, removed.item))
                      }
                    >
                      <RotateCcw aria-hidden />
                      撤销移除
                    </Button>
                  )}
                  {!dirty &&
                    problem.status === 'ACTIVE' &&
                    problem.testData &&
                    !busy &&
                    (!uploadedDigest || uploadedDigest === savedDigest || status) && (
                      <Button variant="outline" onPress={onCalibrate}>
                        开始标定
                      </Button>
                    )}
                  {dirty ? (
                    <Button
                      variant="ghost"
                      isDisabled={busy}
                      onPress={() => setConfirmation('discard')}
                    >
                      {conflict ? '放弃草稿并刷新' : '放弃修改'}
                    </Button>
                  ) : null}
                  {dirty && (
                    <Button
                      isDisabled={!canSave}
                      isPending={save.isPending}
                      aria-keyshortcuts="Meta+S Control+S"
                      onPress={requestSave}
                    >
                      {save.isPending && <Spinner size="sm" color="current" />}
                      保存修改
                      <Kbd
                        variant="light"
                        aria-hidden="true"
                        className="hidden text-inherit lg:inline-flex"
                      >
                        <Kbd.Content>{modKey === '⌘' ? '⌘ S' : 'Ctrl+S'}</Kbd.Content>
                      </Kbd>
                    </Button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="min-w-0">
              {imported && (
                <div className="mb-5 flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    onPress={() => {
                      setZip(undefined);
                      setSelectedKey(undefined);
                      setFilter('');
                    }}
                  >
                    查看测试点
                  </Button>
                  {!blockedReason && <Button onPress={onCalibrate}>开始标定</Button>}
                </div>
              )}
              <TestDataArchivePanel
                chooseRef={chooseZip}
                imported={imported}
                isPublic={problem.visibility === 'PUBLIC'}
                testData={problem.testData}
                blockedReason={archiveBlockedReason}
                isUploading={isUploading}
                uploadMessage={
                  zip !== 'upload'
                    ? undefined
                    : uploadedDigest && !imported
                      ? (uploadMessage ?? '') +
                        ' 当前显示的数据与本次导入结果不一致，请先刷新核对。'
                      : uploadMessage
                }
                onUpload={selectArchive}
                onCancelUpload={onCancelUpload}
              />
            </div>
          )}
          {nameAction ? (
            <TestcaseNameDialog
              initialName={nameAction === 'add' ? nextTestcaseName(testcases) : nameAction.name}
              title={nameAction === 'add' ? '新增测试点' : '重命名测试点'}
              usedNames={testcases
                .filter((item) => nameAction === 'add' || item.key !== nameAction.key)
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
            title={problem.visibility === 'PUBLIC' ? '导入公开题目的测试数据' : '替换测试数据'}
            description={
              archiveIsStale
                ? '当前测试数据已更新。请取消并核对数据后重新选择 ZIP。'
                : (archiveBlockedReason ??
                  `将用 ${archive?.file.name ?? ''} 整份替换现有 ${problem.testData?.testcaseCount ?? 0} 组数据。${problem.visibility === 'PUBLIC' ? publicTestDataImpact : '内容变化时旧标定将过期。'}`)
            }
            confirmLabel="确认导入"
            confirmDisabled={!canImport || archiveIsStale}
            onConfirm={() => {
              if (archive && canImport && !archiveIsStale) {
                startUpload(archive.file, archive.baseDigest);
              }
            }}
          />
          <ConfirmationDialog
            confirmDisabled={confirmation === 'public-save' ? !canSave : busy}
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
              else {
                if (conflict || confirmation === 'reload') await refresh();
                resetDraft();
              }
            }}
          />
        </>
      )}
    </section>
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
    <Modal.Backdrop
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Container size="sm">
        <Modal.Dialog className="gap-4 overflow-y-auto max-sm:p-4">
          <Modal.Header className="pr-7">
            <Modal.Heading>{title}</Modal.Heading>
          </Modal.Header>
          <Form
            validationBehavior="aria"
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              setAttempted(true);
              if (!error) onConfirm(name);
            }}
          >
            <Label htmlFor={id} isInvalid={attempted && Boolean(error)}>
              测试点名称
            </Label>
            <Input
              ref={focusTestcaseName}
              id={id}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder="例如 01"
              maxLength={124}
              aria-invalid={attempted && Boolean(error)}
              aria-describedby={attempted && error ? id + '-error' : undefined}
            />
            {attempted && error ? (
              <p
                role="alert"
                id={id + '-error'}
                className="text-danger-soft-foreground min-w-0 text-sm"
              >
                {error}
              </p>
            ) : null}
            <Modal.Footer>
              <Button slot="close" variant="outline" size="lg">
                取消
              </Button>
              <Button type="submit" size="lg">
                确定
              </Button>
            </Modal.Footer>
          </Form>
          <Modal.CloseTrigger aria-label="关闭" />
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
