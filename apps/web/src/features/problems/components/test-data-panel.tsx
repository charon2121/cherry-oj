import {
  Button,
  cn,
  Form,
  Input,
  Kbd,
  Label,
  Modal,
  SearchField,
  Spinner,
  Tabs,
  ToggleButton,
  Typography,
  typographyVariants,
} from '@heroui/react';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ListFilter, Pencil, RotateCcw } from 'lucide-react';
import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { EditorSessions } from '@/components/editors/editor-sessions';
import type { TextEditorHandle } from '@/components/editors/text-editor';
import { RequestState } from '@/components/request-state';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AdminProblem, AnswerCases, EditTestDataRequest } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { modKey } from '@/lib/use-mod-enter';

import { editTestData, TEST_DATA_EDIT_FILE_MAX_BYTES } from '../api/test-data-files-api';
import type { TestDataLimits } from '../hooks/use-test-data-limits';
import { useWorkbenchMedia } from '../hooks/use-workbench-media';
import {
  type AnswerDraft,
  appendAnswerInputs,
  maxAnswerCases,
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
  moveTestcases,
  nextTestcaseName,
  testcaseNamePattern,
  type TestDataDraft,
  testDataEditRequest,
  type TestDataSide,
  type TestDataText,
  utf8Size,
  writesEmptyOutput,
} from '../lib/test-data-draft';
import { appendTestDataFiles } from '../lib/test-data-import';
import type { LimitReview } from '../lib/test-data-limits';
import { readSelection, selectionBlock } from '../lib/test-data-selection';
import { ConfirmationDialog, formatBytes } from './problem-workbench-dialogs';
import {
  type DataTool,
  TestDataAddMenu,
  TestDataFileActions,
  TestDataTools,
} from './test-data-add-menu';
import { TestDataArchivePanel } from './test-data-archive-panel';
import {
  hasCaseEdits,
  matchesTestcase,
  TestDataCaseList,
  TestDataCasePicker,
} from './test-data-case-picker';
import { TestDataConfirmation } from './test-data-confirmation';
import { type FileListPosition, TestDataFileList } from './test-data-file-list';
import { TestDataFilePane } from './test-data-file-pane';
import { TestDataMoveDialog } from './test-data-move-dialog';
import { TestDataVerification } from './test-data-verification';

export type TestDataActivity = 'reading' | 'saving';

export type TestDataSaveHandle = { requestSave: () => void };
export type TestDataSaveState = {
  count: number;
  emptyOutputs: number;
  canSave: boolean;
  error?: string | undefined;
};

type TestDataPanelProps = {
  ref?: Ref<TestDataSaveHandle>;
  onSaveStateChange?: (state: TestDataSaveState) => void;
  open: boolean;
  onActivityChange: (activity: TestDataActivity | undefined) => void;
  returnAction?: { label: string; onReturn: () => void } | undefined;
  problem: AdminProblem;
  blockedReason: string | undefined;
  refresh: () => Promise<void>;
  onDirtyChange: (scope: string | undefined) => void;
  onPendingInputsChange: (pending: boolean) => void;
  isUploading: boolean;
  uploadMessage: string | undefined;
  onUpload: (file: File, baseDigest: string | null, review?: LimitReview) => void;
  dataLimits: TestDataLimits;
  onCancelUpload: () => void;
  uploadedDigest: string | undefined;
  answerDraft: AnswerDraft | undefined;
  buildAvailable?: boolean | undefined;
  onUpdateAnswers: (inputs: AnswerCases, digest: string) => void;
  onGenerate: (view: DataTool, draft?: AnswerDraft) => void;
  onCalibrate: () => void;
};

const emptyCases: DraftTestcase[] = [];
// 每页刚好可以一次全选更新答案。过滤和编辑始终基于整套数据。
const pageSize = maxAnswerCases;

function fileRows(testcases: DraftTestcase[], filter: string, editsOnly: boolean) {
  return testcases
    .map((item, index) => ({ item, number: index + 1 }))
    .filter(({ item }) => (!editsOnly || hasCaseEdits(item)) && matchesTestcase(item.name, filter));
}
type Confirmation = 'discard' | 'reload' | 'public-save';
const conflictMessage =
  '服务器上的测试数据已更新。当前草稿仍保留，可以复制内容，或放弃草稿后加载最新数据。';
const requireTestcase = '至少保留一组测试点才能保存';

function focusTestcaseName(node: HTMLInputElement | null) {
  node?.focus({ preventScroll: true });
  node?.select();
}

// 手机软键盘可能只缩小可视视口。双指缩放时保持原布局，避免打断阅读。
function visibleHeight() {
  const viewport = window.visualViewport;
  return Math.floor(viewport?.scale === 1 ? viewport.height : window.innerHeight);
}

function watchHeight(notify: () => void) {
  const viewport = window.visualViewport ?? window;
  viewport.addEventListener('resize', notify);
  return () => viewport.removeEventListener('resize', notify);
}

const inactiveHeight = () => 0;
const skipWatch = () => () => {};

export function TestDataPanel({
  ref,
  onSaveStateChange,
  open,
  onActivityChange,
  returnAction,
  problem,
  blockedReason,
  refresh,
  onDirtyChange,
  onPendingInputsChange,
  isUploading,
  uploadMessage,
  onUpload,
  dataLimits,
  onCancelUpload,
  uploadedDigest,
  answerDraft,
  buildAvailable,
  onUpdateAnswers,
  onGenerate,
  onCalibrate,
}: TestDataPanelProps) {
  const [zip, setZip] = useState<'select' | 'upload'>();
  const [reading, setReading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [side, setSide] = useState<TestDataSide>('input');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const [editsOnly, setEditsOnly] = useState(false);
  const [nameAction, setNameAction] = useState<'add' | DraftTestcase>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [archive, setArchive] = useState<{
    file: File;
    baseDigest: string | null;
    visibility: AdminProblem['visibility'];
  }>();
  const [saved, setSaved] = useState<{ digest: string; message: string; replaced: boolean }>();
  const status =
    saved && saved.digest === problem.testData?.digest
      ? saved.message +
        (saved.replaced && problem.visibility === 'PRIVATE' ? '请重新设置运行限制。' : '')
      : undefined;
  const [validationError, setValidationError] = useState<string>();
  const [oversizeError, setOversizeError] = useState<string>();
  const expectedUserId = useAdminId();
  const [draft, setDraft] = useState<TestDataDraft>();
  const [pendingInputs, setPendingInputs] = useState<AnswerCases>([]);
  const listPosition = useRef<FileListPosition>({ offset: 0 });
  const panel = useRef<HTMLElement>(null);
  const resumeTool = useRef<'update' | 'add' | undefined>(undefined);
  const nextKey = useRef(0);
  const files = useRef<HTMLInputElement>(null);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const zipTrigger = useRef<HTMLButtonElement>(null);
  const generateTrigger = useRef<HTMLButtonElement>(null);
  const updateTrigger = useRef<HTMLButtonElement>(null);
  const chooseZip = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const selectedTab = useRef<HTMLDivElement>(null);
  const inputRef = useRef<TextEditorHandle>(null);
  const outputRef = useRef<TextEditorHandle>(null);
  const editorRef = side === 'input' ? inputRef : outputRef;
  const showPair = useWorkbenchMedia('(min-width: 70rem)');
  const [sessions, setSessions] = useState(() => new EditorSessions());
  const [undo, setUndo] = useState<{ before: TestDataDraft; movedKey?: string }>();
  const [moving, setMoving] = useState<{ items: DraftTestcase[]; digest: string | null }>();
  const baseline = useMemo(() => createTestDataDraft(problem.testData), [problem.testData]);
  const current = draft ?? baseline;
  const testcases = current?.testcases ?? emptyCases;
  const selected = testcases.find((item) => item.key === selectedKey);
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [selectionDigest, setSelectionDigest] = useState(current?.baseDigest);
  if (selectionDigest !== current?.baseDigest) {
    setSelectionDigest(current?.baseDigest);
    setSelection(new Set());
  }
  const chosen = selection.size ? testcases.filter((item) => selection.has(item.key)) : emptyCases;
  const dirty = draft !== undefined;
  const scope = draft && describeTestDataChanges(draft);

  useEffect(() => onDirtyChange(scope), [scope, onDirtyChange]);
  useEffect(
    () => onPendingInputsChange(pendingInputs.length > 0),
    [pendingInputs.length, onPendingInputsChange],
  );

  const save = useMutation({
    gcTime: 0,
    mutationFn: ({
      request,
      review,
    }: {
      request: EditTestDataRequest;
      review: LimitReview | undefined;
    }) => editTestData(expectedUserId, problem.id, request, review),
    onError: async (error, { review }) => {
      if (
        review &&
        error instanceof ApiError &&
        (error.status === 409 || error.kind !== 'http' || (error.status ?? 500) >= 500)
      ) {
        await refresh();
      }
    },
    onSuccess: async (updated, { request, review }) => {
      setSaved({
        digest: updated.digest,
        message:
          updated.digest === request.baseDigest
            ? '已保存。'
            : `已保存 ${updated.testcaseCount} 组测试数据。`,
        replaced: !review && request.baseDigest !== null && request.baseDigest !== updated.digest,
      });
      await dataLimits.finish(updated, review);
      if (selected) setSelectedKey(`saved:${selected.name}`);
      setUndo(undefined);
      setSelection(new Set());
      setDraft(undefined);
      setEditsOnly(false);
      save.reset();
    },
  });
  // 公开题的 409 也可能只是题目配置变化。已重读且数据仍相同，可以保留草稿重新确认。
  const refreshedPublicData = !!save.variables?.review && problem.visibility === 'PUBLIC';
  const conflict =
    dirty &&
    // 保存完成前，详情可能已经带着新指纹先于其他查询返回。只有本次回执匹配才能排除冲突。
    !(save.isPending && saved && saved.digest === baseline?.baseDigest) &&
    (draft.baseDigest !== baseline?.baseDigest ||
      (!refreshedPublicData &&
        save.error instanceof ApiError &&
        save.error.code === 'TEST_DATA_CHANGED'));
  const selectionController = useRef<AbortController | undefined>(undefined);
  const readInputs = useMutation({
    gcTime: 0,
    mutationFn: ({
      digest,
      names,
      signal,
    }: {
      digest: string;
      names: string[];
      signal: AbortSignal;
    }) => readSelection(problem.id, digest, names, signal),
    onSuccess: (inputs, { digest, signal }) => {
      if (signal.aborted || !open || selected) return;
      if (problem.testData?.digest !== digest || generationBlock) {
        setValidationError('题目或测试数据已变化，请核对后重新选择。');
        return;
      }
      // 当前勾选只更新原测试点的输出，与待上传输入和新增答案草稿隔离。
      resumeTool.current = 'update';
      onUpdateAnswers(inputs, digest);
    },
    onError: (error, { signal }) => {
      if (!signal.aborted) setValidationError(apiErrorMessage(error, '读取测试点失败，请重试。'));
    },
    onSettled: () => {
      selectionController.current?.abort();
      selectionController.current = undefined;
      readInputs.reset();
    },
  });
  useEffect(() => () => selectionController.current?.abort(), [open, selectedKey]);
  const activity =
    reading || readInputs.isPending ? 'reading' : save.isPending ? 'saving' : undefined;
  const busy = isUploading || !!activity;
  useEffect(() => onActivityChange(activity), [activity, onActivityChange]);
  // 本地添加与编辑不会改动线上数据。提交或导入 ZIP 时才依赖题目已保存。
  const canEdit = current !== undefined && problem.status === 'ACTIVE' && !busy;
  const canSave =
    canEdit && !blockedReason && dirty && testcases.length > 0 && !conflict && !oversizeError;
  const archiveBlockedReason = dirty ? '请先保存或放弃在线编辑的修改。' : blockedReason;
  const canImport = !archiveBlockedReason && !busy;
  const savedDigest = problem.testData?.digest ?? null;
  const archiveIsStale =
    archive !== undefined &&
    (archive.baseDigest !== savedDigest || archive.visibility !== problem.visibility);
  const archiveDescription = archiveIsStale
    ? '当前测试数据已更新。请取消并核对数据后重新选择 ZIP。'
    : (archiveBlockedReason ??
      (problem.testData
        ? `将用 ${archive?.file.name ?? ''} 整份替换现有 ${problem.testData.testcaseCount} 组数据。`
        : `将导入 ${archive?.file.name ?? ''} 并立即生效。`));
  const emptyOutputs = testcases.filter(writesEmptyOutput).length;
  const saveError = conflict
    ? conflictMessage
    : (oversizeError ??
      (save.isError ? apiErrorMessage(save.error, '测试数据保存失败。') : undefined));
  const count = testcases.length;
  const saveBlock = blockedReason ?? (dirty && !count ? requireTestcase : undefined);
  const imported =
    zip === 'upload' && !!problem.testData && uploadedDigest === savedDigest && !isUploading;
  const feedback = !dirty && !busy ? dataLimits.receipt?.message : undefined;
  const limitsReady = dataLimits.receipt?.complete ?? !!dataLimits.review;
  const limitAction = limitsReady
    ? '查看运行限制'
    : dataLimits.receipt
      ? '核对运行限制'
      : '设置运行限制';
  const allowGeneration = problem.visibility === 'PRIVATE' && problem.status === 'ACTIVE';
  const generationBlock = !allowGeneration
    ? '仅在用的私有题可生成数据。'
    : buildAvailable === false
      ? '执行服务未配置，暂不能生成数据。'
      : dirty
        ? archiveBlockedReason
        : undefined;
  const updateBlock =
    allowGeneration && dirty && buildAvailable !== false
      ? '保存修改后可更新答案。'
      : (generationBlock ?? selectionBlock(chosen));
  const view = zip ? 'zip' : selected ? 'editor' : 'list';
  const editing = open && view === 'editor';
  const height = useSyncExternalStore(
    editing ? watchHeight : skipWatch,
    editing ? visibleHeight : inactiveHeight,
    inactiveHeight,
  );
  const compact = editing && height < 576;
  const canAppend = canEdit && testcases.length < maxTestcases;
  const filtered = editsOnly && dirty && testcases.length > 0;
  const allowMove = testcases.length > 1 && (editing || (!filtered && !filter.trim()));
  const showSearch = !!filter || testcases.length > 7;
  const rows = view === 'list' && open ? fileRows(testcases, filter, filtered) : [];
  const activePage = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  function showPage(next: number, index?: number) {
    listPosition.current = index === undefined ? { offset: 0 } : { index };
    setPage(next);
  }
  const showEdits =
    dirty &&
    (filtered || (testcases.some(hasCaseEdits) && testcases.some((item) => !hasCaseEdits(item))));
  const chooseFiles = () => files.current?.click();

  // 文件编辑区切出后会卸载。仅当上次焦点在这份文件内，才恢复输入，避免抢走列表或工具栏焦点。
  const resumeFile = useRef<string | null>(null);
  const fileId = selected && !zip ? `${selected.key}:${side}` : null;
  useEffect(() => {
    if (!open || !fileId || resumeFile.current !== fileId) return;
    const focused = document.activeElement;
    if (focused === document.body || focused?.closest('.studio-steps [aria-current]')) {
      editorRef.current?.focus();
    }
  }, [open, fileId, showPair, editorRef]);

  const fileName = selected && !zip ? `${selected.name}.${fileExtensions[side]}` : null;
  const lastView = useRef({ view, fileName });
  useLayoutEffect(() => {
    const returning = open && resumeTool.current;
    const previous = lastView.current;
    lastView.current = { view, fileName };
    if (previous.view === view && !returning) return;
    if (!open) return;
    resumeTool.current = undefined;
    // 等待弹层归还焦点、列表恢复滚动位置和文件页签挂载。新建时优先保留编辑器焦点。
    const frame = window.requestAnimationFrame(() => {
      if (view === 'editor' && panel.current?.querySelector('[data-slot="text-editor"] :focus'))
        return;
      let target: HTMLElement | null = addTrigger.current;
      if (returning === 'update') target = updateTrigger.current ?? target;
      if (returning === 'add') target = generateTrigger.current ?? target;
      if (!returning) {
        if (view === 'zip') target = chooseZip.current;
        else if (view === 'editor') {
          if (showPair && editorRef.current?.focus()) return;
          target = selectedTab.current;
        } else if (previous.view === 'zip') {
          target = zipTrigger.current ?? target;
        } else if (previous.fileName) {
          target =
            panel.current?.querySelector<HTMLButtonElement>(
              `button[data-file="${CSS.escape(previous.fileName)}"]`,
            ) ?? target;
        }
      }
      const destination = target && !target.matches(':disabled') ? target : backButton.current;
      destination?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [view, fileName, open, showPair, editorRef]);

  async function importFiles(files: File[]) {
    if (!files.length || !canEdit || !current) return;
    if (files.some((file) => file.name.toLowerCase().endsWith('.zip'))) {
      const [file] = files;
      if (!file || files.length !== 1) setValidationError('请一次仅选择一份 ZIP 文件。');
      else if (!canImport) setValidationError(archiveBlockedReason);
      else setArchive({ file, baseDigest: savedDigest, visibility: problem.visibility });
      return;
    }
    setReading(true);
    setValidationError(undefined);
    try {
      if (allowGeneration && files.every((file) => file.name.endsWith('.in'))) {
        if (buildAvailable === false) {
          setValidationError('当前无法生成答案，请同时选择同名的 .in 和 .out 文件。');
          return;
        }
        const added = await readAnswerFiles(files, pendingInputs);
        setPendingInputs([...pendingInputs, ...added]);
        setSelectedKey(undefined);
        return;
      }
      const next = await appendTestDataFiles(current, files, nextKey.current);
      showPage(
        Math.floor(current.testcases.length / pageSize),
        current.testcases.length % pageSize,
      );
      nextKey.current += next.testcases.length - current.testcases.length;
      setDraft(next);
      setOversizeError(undefined);
      setEditsOnly(false);
      setSaved(undefined);
      setUndo(undefined);
      setSelection(new Set());
      setSelectedKey(undefined);
      setFilter('');
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : '文件读取失败，请重新选择。');
    } finally {
      setReading(false);
    }
  }

  function openDataTool(next: DataTool, inputs?: AnswerCases) {
    if (busy || (next !== 'jobs' && generationBlock)) return;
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
    resumeTool.current = next === 'answers' ? 'add' : undefined;
    onGenerate(next, draft);
  }

  function updateCases(
    update: (cases: DraftTestcase[]) => DraftTestcase[],
    options?: { keepSelection: boolean },
  ) {
    setDraft((previous) => {
      const base = previous ?? baseline;
      if (!base) return undefined;
      const next = { ...base, testcases: update(base.testcases) };
      return isTestDataDraftDirty(next) ? next : undefined;
    });
    setUndo(undefined);
    if (selection.size && !options?.keepSelection) setSelection(new Set());
    setSaved(undefined);
    setValidationError(undefined);
    setOversizeError(undefined);
    if (save.isError && !conflict) save.reset();
  }

  function remove(items: DraftTestcase[]) {
    const keys = new Set(items.map(({ key }) => key));
    updateCases((cases) => cases.filter((c) => !keys.has(c.key)));
    if (current) setUndo({ before: current });
    if (selected) {
      const position = testcases.indexOf(selected);
      setSelectedKey((testcases[position + 1] ?? testcases[position - 1])?.key);
    }
  }

  function startUpload(file: File, baseDigest: string | null, review?: LimitReview) {
    if (problem.visibility === 'PUBLIC' && (!review || baseDigest !== review.digest)) return;
    dataLimits.dismiss();
    setUndo(undefined);
    setSelection(new Set());
    setSaved(undefined);
    setValidationError(undefined);
    setZip('upload');
    onUpload(file, baseDigest, review);
  }

  function selectArchive(file: File) {
    if (!canImport) return;
    if (problem.testData || problem.visibility === 'PUBLIC')
      setArchive({ file, baseDigest: savedDigest, visibility: problem.visibility });
    else startUpload(file, savedDigest);
  }

  function updateText(fileSide: TestDataSide, original: TestDataText, value: string) {
    if (!selected) return;
    updateCases((cases) =>
      cases.map((item) => {
        if (item.key !== selected.key) return item;
        const updated = { ...item };
        if (item.source && value === original.text) delete updated[fileSide];
        else updated[fileSide] = { original, text: value };
        return updated;
      }),
    );
  }

  function saveDraft(review?: LimitReview) {
    if (!canSave || !draft || (problem.visibility === 'PUBLIC' && !review)) return;
    setValidationError(undefined);
    const request = testDataEditRequest(draft);
    for (const item of request.testcases) {
      for (const [extension, value] of [
        ['in', item.input],
        ['out', item.output],
      ] as const) {
        if (value !== undefined && utf8Size(value) > TEST_DATA_EDIT_FILE_MAX_BYTES) {
          const file = draft.testcases.find((testcase) => testcase.name === item.name);
          if (file) {
            setZip(undefined);
            setSelectedKey(file.key);
            setSide(extension === 'in' ? 'input' : 'output');
            if (!matchesTestcase(item.name, filter)) setFilter('');
          }
          setOversizeError(
            `${item.name}.${extension} 超过单文件编辑上限 ${formatBytes(TEST_DATA_EDIT_FILE_MAX_BYTES)}。`,
          );
          return;
        }
      }
    }
    dataLimits.dismiss();
    save.mutate({ request, review });
  }

  function requestSave() {
    if (!canSave) return;
    if (problem.visibility === 'PUBLIC') setConfirmation('public-save');
    else saveDraft();
  }

  // 跨步骤只传递摘要。实际保存始终由本面板读取最新草稿、核对基线并执行公开题确认。
  useImperativeHandle(ref, () => ({ requestSave }));
  useEffect(() => {
    onSaveStateChange?.({ count, emptyOutputs, canSave, error: saveError ?? saveBlock });
  }, [count, emptyOutputs, canSave, saveError, saveBlock, onSaveStateChange]);

  function resetDraft() {
    setSessions(new EditorSessions());
    setUndo(undefined);
    setSelection(new Set());
    setDraft(undefined);
    setEditsOnly(false);
    setValidationError(undefined);
    setOversizeError(undefined);
    setSaved(undefined);
    save.reset();
  }

  function leaveEditor() {
    if (selected) {
      const query = matchesTestcase(selected.name, filter) ? filter : '';
      const edits = filtered && hasCaseEdits(selected);
      const index = fileRows(testcases, query, edits).findIndex(
        ({ item }) => item.key === selected.key,
      );
      const nextPage = Math.floor(index / pageSize);
      if (nextPage !== page) showPage(nextPage, index % pageSize);
      setFilter(query);
      setEditsOnly(edits);
    }
    setSelectedKey(undefined);
  }

  function revealMovedCase(item: DraftTestcase, index: number) {
    if (selected || !allowMove) return;
    const nextPage = Math.floor(index / pageSize);
    if (activePage !== nextPage) showPage(nextPage, index % pageSize);
    window.requestAnimationFrame(() => {
      panel.current
        ?.querySelector<HTMLButtonElement>(`button[data-file="${CSS.escape(item.name + '.in')}"]`)
        ?.focus();
    });
  }

  function move(items: DraftTestcase[], target: number | 'choose') {
    if (!canEdit || !allowMove || !items.length) return;
    if (target === 'choose') {
      setMoving({ items, digest: current.baseDigest });
      return;
    }
    const keys = new Set(items.map(({ key }) => key));
    const next = moveTestcases(testcases, keys, target);
    const first = next[target - 1];
    if (next === testcases || !first) return;
    updateCases(() => next, { keepSelection: true });
    setUndo({ before: current, movedKey: first.key });
    // 编辑器展示全量顺序。移位后返回同一位置，避免沿用列表之前的筛选而隐藏相邻测试点。
    if (selected) {
      setFilter('');
      setEditsOnly(false);
    }
    revealMovedCase(first, target - 1);
  }

  function undoChange() {
    if (!undo) return;
    const { before, movedKey } = undo;
    updateCases(() => before.testcases, { keepSelection: !!movedKey });
    if (movedKey) {
      const index = before.testcases.findIndex((item) => item.key === movedKey);
      const item = before.testcases[index];
      if (item) revealMovedCase(item, index);
    }
  }

  function appendCase(name: string) {
    if (!canAppend) return;
    const key = `new:${nextKey.current++}`;
    updateCases((cases) => [...cases, { key, name }]);
    setSelectedKey(key);
    setEditsOnly(false);
    setFilter('');
    setSide('input');
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }

  function renameOrAdd(name: string) {
    if (!canEdit || !nameAction) return;
    if (nameAction === 'add') {
      appendCase(name);
    } else if (name !== nameAction.name) {
      updateCases((cases) =>
        cases.map((item) => (item.key === nameAction.key ? { ...item, name } : item)),
      );
      if (!matchesTestcase(name, filter) || (filtered && !hasCaseEdits({ ...nameAction, name }))) {
        setFilter('');
        setEditsOnly(false);
        const index = testcases.findIndex((item) => item.key === nameAction.key);
        if (index >= 0) showPage(Math.floor(index / pageSize), index % pageSize);
      }
    }
    setNameAction(undefined);
  }

  function addNext() {
    appendCase(nextTestcaseName(testcases));
  }

  // 快捷键只作用于文件本身，不截获查找、筛选、重命名弹层或编辑器的普通换行。
  function handleFileKey(event: ReactKeyboardEvent<HTMLElement>) {
    if (
      !['F2', 'ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) ||
      !open ||
      zip ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      !(event.target instanceof HTMLElement) ||
      !event.currentTarget.contains(event.target)
    )
      return;
    const file = event.target.closest<HTMLButtonElement>('button[data-case-column]');
    const inEditor =
      event.target.matches('[role="textbox"]') && event.target.closest('[data-slot="text-editor"]');
    if (!file && !inEditor) return;
    if (
      event.shiftKey &&
      (event.metaKey || event.ctrlKey) &&
      event.key === 'Enter' &&
      editing &&
      canAppend
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) addNext();
      return;
    }
    if (event.shiftKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'F2' && canEdit) {
      const item = file ? testcases.find(({ key }) => key === file.dataset.caseKey) : selected;
      if (item) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) setNameAction(item);
      }
      return;
    }
    if (!file || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    const column = event.currentTarget.querySelectorAll<HTMLButtonElement>(
      `button[data-case-column="${file.dataset.caseColumn}"]`,
    );
    const index = Array.from(column).indexOf(file);
    event.preventDefault();
    column[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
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
        event.target.closest(
          ':is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]):not([data-closed])',
        )
      )
        return;
      saveFromKeyboard();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, zip]);

  const picker = {
    testcases,
    canEdit,
    order:
      selected && allowMove
        ? {
            position: testcases.indexOf(selected) + 1,
            count: testcases.length,
            move: (target: number | 'choose') => move([selected], target),
          }
        : undefined,
    onChoose: setSelectedKey,
    onRename: () => setNameAction(selected),
    onRemove: () => {
      if (selected) remove([selected]);
    },
  };
  const emptyList =
    !!current && problem.status === 'ACTIVE' && !testcases.length && !pendingInputs.length;
  const actions = {
    busy,
    canAppend,
    onAdd: () => setNameAction('add'),
    onChooseFiles: chooseFiles,
    onZip: () => setZip('select'),
  };
  const fileProps = selected &&
    current && {
      compact,
      sessions,
      problemId: problem.id,
      baseDigest: current.baseDigest,
      testcase: selected,
      readOnly: !canEdit,
      onRefresh: () => {
        if (dirty) setConfirmation('reload');
        else void refresh();
      },
    };
  return (
    <section
      ref={panel}
      aria-label="测试数据"
      data-file-editing={editing ? (compact ? 'compact' : 'full') : undefined}
      style={
        editing ? { height: `calc(${height}px - var(--studio-top,8rem) - 1.5rem)` } : undefined
      }
      hidden={!open}
      onKeyDownCapture={handleFileKey}
      onFocusCapture={({ target }) => {
        const focusedSide = target.closest<HTMLElement>('[data-file-side]')?.dataset.fileSide;
        if (showPair && (focusedSide === 'input' || focusedSide === 'output')) {
          setSide(focusedSide);
        }
        resumeFile.current =
          selected &&
          target.matches('[role="textbox"]') &&
          target.closest('[data-slot="text-editor"]')
            ? `${selected.key}:${focusedSide ?? side}`
            : null;
      }}
      className={cn(
        'studio-panel @container min-w-0',
        editing
          ? ['flex flex-col pb-2', compact ? 'gap-2' : 'gap-3']
          : rows.length > 2
            ? 'studio-file-layout grid pb-2'
            : 'grid gap-3 pb-8',
      )}
    >
      {open && (
        <>
          <header
            className={cn(
              'flex min-w-0 shrink-0 flex-wrap items-center gap-2',
              editing && '@max-xl:gap-1',
            )}
          >
            {(zip && !imported) || (!zip && selected) ? (
              <Button
                ref={backButton}
                variant="ghost"
                className="px-2"
                aria-label={zip && selected ? '返回文件编辑' : '返回文件列表'}
                isDisabled={busy}
                onPress={() => {
                  if (zip) setZip(undefined);
                  else leaveEditor();
                }}
              >
                <ArrowLeft aria-hidden />
                <span className={editing ? '@max-xl:hidden' : undefined}>
                  {zip && selected ? '文件编辑' : '文件列表'}
                </span>
              </Button>
            ) : null}
            <h2
              className={typographyVariants({ type: 'h6' }).base({
                class: selected && !zip ? 'sr-only' : undefined,
              })}
            >
              {zip ? 'ZIP 导入' : '测试数据'}
            </h2>
            {view === 'list' && testcases.length > 0 && (
              <span className="text-muted text-sm tabular-nums">
                {filter || filtered ? rows.length + ' / ' : ''}
                {testcases.length} 组
                {!dirty && problem.testData && (
                  <span className="@max-sm:hidden">
                    {' '}
                    · {formatBytes(problem.testData.totalBytes)}
                  </span>
                )}
              </span>
            )}
            {returnAction ? (
              <Button
                variant="ghost"
                className={cn(editing && '@max-xl:order-last')}
                isDisabled={busy}
                onPress={returnAction.onReturn}
              >
                <ArrowLeft aria-hidden />
                {returnAction.label}
              </Button>
            ) : null}
            {!zip && (
              <>
                {selected && <TestDataCasePicker {...picker} selectedKey={selected.key} />}
                <input
                  ref={files}
                  type="file"
                  multiple
                  accept=".in,.out,.zip"
                  aria-label="测试点文件"
                  hidden
                  disabled={!canEdit}
                  onChange={(event) => {
                    void importFiles(Array.from(event.currentTarget.files ?? []));
                    event.currentTarget.value = '';
                  }}
                />
                <span className={cn('grow', editing && '@max-xl:hidden')} />
                {!selected && (showSearch || showEdits) && (
                  <div
                    className={cn(
                      'flex min-w-0 items-center gap-2',
                      showSearch && showEdits
                        ? '@max-5xl:order-last @max-5xl:w-full'
                        : '@max-4xl:order-last @max-4xl:w-full',
                    )}
                  >
                    {showSearch && (
                      <SearchField
                        aria-label="筛选测试点"
                        value={filter}
                        onChange={(query) => {
                          showPage(0);
                          setFilter(query);
                        }}
                        className="min-w-0 grow @2xl:w-52"
                      >
                        <SearchField.Group>
                          <SearchField.SearchIcon />
                          <SearchField.Input className="min-w-0" placeholder="搜索文件名" />
                          <SearchField.ClearButton aria-label="清除搜索" />
                        </SearchField.Group>
                      </SearchField>
                    )}
                    {showEdits && (
                      <ToggleButton
                        isSelected={filtered}
                        onChange={(edits) => {
                          showPage(0);
                          setEditsOnly(edits);
                        }}
                        className="shrink-0"
                        variant="ghost"
                        size="sm"
                      >
                        <ListFilter aria-hidden />
                        仅看新增和修改
                      </ToggleButton>
                    )}
                  </div>
                )}
                {selected ? (
                  <>
                    {canEdit && (
                      <Button
                        variant="ghost"
                        className="@max-xl:hidden"
                        aria-keyshortcuts="F2"
                        aria-label={`重命名测试点 ${selected.name}`}
                        render={(props) => (
                          <button {...props} title={`重命名 ${selected.name} (F2)`} />
                        )}
                        onPress={() => setNameAction(selected)}
                      >
                        <Pencil aria-hidden />
                        重命名
                      </Button>
                    )}
                    <TestDataAddMenu
                      {...actions}
                      trigger={addTrigger}
                      hasData={!!problem.testData}
                      nextName={nextTestcaseName(testcases)}
                      onAddNext={addNext}
                    />
                  </>
                ) : (
                  <>
                    {!emptyList && (
                      <TestDataFileActions {...actions} empty={false} zipTrigger={zipTrigger} />
                    )}
                    <TestDataVerification
                      problemId={problem.id}
                      digest={savedDigest}
                      count={problem.testData?.testcaseCount ?? 0}
                      names={chosen.map((test) => test.name)}
                      disabled={busy}
                      readOnly={problem.status === 'ARCHIVED'}
                      blocked={
                        dirty || pendingInputs.length
                          ? '先保存或放弃测试数据修改，再运行验证。'
                          : blockedReason
                      }
                    />
                    {answerDraft && !generationBlock && (
                      <Button
                        ref={generateTrigger}
                        variant="secondary"
                        size="sm"
                        isDisabled={busy}
                        onPress={() => openDataTool('answers')}
                      >
                        继续编辑标程
                      </Button>
                    )}
                    <TestDataTools
                      trigger={addTrigger}
                      busy={busy}
                      reason={generationBlock}
                      onOpen={(next) =>
                        openDataTool(
                          next,
                          next === 'answers' && pendingInputs.length ? pendingInputs : undefined,
                        )
                      }
                    />
                  </>
                )}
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
              ) : selected && fileProps ? (
                <div className="bg-surface text-surface-foreground flex min-h-32 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border @xl:grid @xl:grid-cols-[12rem_minmax(0,1fr)] @xl:grid-rows-[minmax(0,1fr)] @2xl:grid-cols-[13rem_minmax(0,1fr)] @4xl:grid-cols-[15rem_minmax(0,1fr)]">
                  <TestDataCaseList
                    {...picker}
                    selectedKey={selected.key}
                    filter={filter}
                    onFilterChange={setFilter}
                  />
                  {showPair ? (
                    <div className="divide-separator grid min-h-0 min-w-0 grid-cols-2 divide-x">
                      {(['input', 'output'] as const).map((fileSide) => (
                        <TestDataFilePane
                          {...fileProps}
                          key={fileSide}
                          editorRef={fileSide === 'input' ? inputRef : outputRef}
                          headingRef={side === fileSide ? selectedTab : undefined}
                          side={fileSide}
                          onChange={(original, text) => updateText(fileSide, original, text)}
                        />
                      ))}
                    </div>
                  ) : (
                    <Tabs
                      selectedKey={side}
                      onSelectionChange={(value: unknown) => {
                        if (value === 'input' || value === 'output') setSide(value);
                      }}
                      className="min-h-0 min-w-0 flex-1"
                    >
                      <TestDataFilePane
                        {...fileProps}
                        editorRef={editorRef}
                        side={side}
                        fileTabs={
                          <Tabs.ListContainer className="max-w-full shrink-0 @xl:max-w-xs">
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
                                    className="min-w-0 shrink gap-1 px-2 focus-visible:outline-offset-[-2px] @xl:px-3"
                                  >
                                    <span className="@xl:hidden">
                                      {fileSide === 'input' ? '输入' : '输出'}
                                    </span>
                                    <span
                                      className="hidden min-w-0 font-mono @xl:flex"
                                      title={name}
                                    >
                                      <span className="truncate">{selected.name}</span>
                                      <span className="shrink-0">.{extension}</span>
                                    </span>
                                    {selected.source && selected[fileSide] && (
                                      <Pencil
                                        aria-label="已修改"
                                        className="text-warning-soft-foreground hidden size-3.5 shrink-0 @xl:block"
                                      />
                                    )}
                                    <Tabs.Indicator />
                                  </Tabs.Tab>
                                );
                              })}
                            </Tabs.List>
                          </Tabs.ListContainer>
                        }
                        onChange={(original, text) => updateText(side, original, text)}
                      />
                    </Tabs>
                  )}
                </div>
              ) : (
                <TestDataFileList
                  rows={rows}
                  page={activePage}
                  pageSize={pageSize}
                  onPageChange={showPage}
                  editable={problem.status === 'ACTIVE'}
                  selection={selection}
                  chosen={chosen}
                  onSelect={setSelection}
                  onRemoveSelection={() => remove(chosen)}
                  updateTrigger={updateTrigger}
                  readingInputs={readInputs.isPending}
                  onUpdateAnswers={() => {
                    if (!savedDigest || !chosen.length || updateBlock || busy) return;
                    setValidationError(undefined);
                    const controller = new AbortController();
                    selectionController.current = controller;
                    readInputs.mutate({
                      digest: savedDigest,
                      names: chosen.map(({ name }) => name),
                      signal: controller.signal,
                    });
                  }}
                  updateBlock={updateBlock}
                  onMove={allowMove ? move : undefined}
                  hasCases={testcases.length > 0}
                  emptyActions={<TestDataFileActions {...actions} empty zipTrigger={zipTrigger} />}
                  onClearFilter={() => {
                    showPage(0);
                    setFilter('');
                    setEditsOnly(false);
                  }}
                  positionRef={listPosition}
                  allowGeneration={allowGeneration}
                  canReadInputs={allowGeneration && buildAvailable !== false}
                  inputs={pendingInputs}
                  generationBlock={generationBlock}
                  onGenerate={() => openDataTool('answers', pendingInputs)}
                  onCancelInputs={() => {
                    setPendingInputs([]);
                    setValidationError(undefined);
                  }}
                  canEdit={canEdit}
                  onOpen={(item, fileSide) => {
                    setSelectedKey(item.key);
                    setSide(fileSide);
                  }}
                  onRename={setNameAction}
                  onRemove={(item) => remove([item])}
                  onImport={(files) => void importFiles(files)}
                />
              )}
              <div className="studio-file-actions flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="flex min-w-0 grow basis-24 flex-wrap items-center gap-x-3">
                  {saveError || validationError ? (
                    <p
                      role="alert"
                      className="text-danger-soft-foreground min-w-0 text-sm wrap-anywhere"
                    >
                      {saveError ?? validationError}
                    </p>
                  ) : (
                    <p
                      role="status"
                      className={cn(
                        'min-w-0 text-sm wrap-anywhere',
                        feedback && dataLimits.receipt
                          ? dataLimits.receipt.complete
                            ? 'text-success-soft-foreground'
                            : 'text-warning-soft-foreground'
                          : 'text-muted',
                      )}
                    >
                      {feedback ??
                        (save.isPending ? '正在保存测试数据…' : undefined) ??
                        (dirty ? saveBlock : undefined) ??
                        status ??
                        (!dirty && !busy ? dataLimits.reason : undefined) ??
                        scope?.split(' · ').map((part, index) => (
                          <Fragment key={part}>
                            {index > 0 && ' · '}
                            <span className="inline-block max-w-full break-keep">{part}</span>
                          </Fragment>
                        ))}
                    </p>
                  )}
                  {emptyOutputs > 0 && (
                    <Typography type="body-sm" className="text-warning-soft-foreground min-w-0">
                      {emptyOutputs} 组未填输出，留空会保存为空文件。
                    </Typography>
                  )}
                  {dirty &&
                    !busy &&
                    problem.testData &&
                    !conflict &&
                    !blockedReason &&
                    problem.visibility === 'PRIVATE' && (
                      <Typography type="body-sm" className="text-warning-soft-foreground min-w-0">
                        内容变化后需重新设置运行限制。
                      </Typography>
                    )}
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  {undo &&
                    (!undo.movedKey || dirty) &&
                    undo.before.baseDigest === current?.baseDigest &&
                    canEdit && (
                      <Button
                        variant="outline"
                        className="@max-sm:min-w-9 @max-sm:px-2"
                        aria-label={undo.movedKey ? '撤销移动' : '撤销移除'}
                        onPress={undoChange}
                      >
                        <RotateCcw aria-hidden />
                        <span className="@max-sm:hidden">
                          {undo.movedKey ? '撤销移动' : '撤销移除'}
                        </span>
                      </Button>
                    )}
                  {!dirty &&
                    problem.status === 'ACTIVE' &&
                    problem.testData &&
                    !busy &&
                    (!uploadedDigest || uploadedDigest === savedDigest || status) && (
                      <Button onPress={onCalibrate} variant={limitsReady ? 'outline' : 'primary'}>
                        {limitAction}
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
                      showPage(0);
                      setFilter('');
                    }}
                  >
                    查看测试点
                  </Button>
                  {!blockedReason && (
                    <Button onPress={onCalibrate} variant={limitsReady ? 'outline' : 'primary'}>
                      {limitAction}
                    </Button>
                  )}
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
                      : (feedback ?? uploadMessage)
                }
                onUpload={selectArchive}
                onCancelUpload={onCancelUpload}
              />
            </div>
          )}
          {moving && canEdit && moving.digest === current.baseDigest && (
            <TestDataMoveDialog
              cases={testcases}
              items={moving.items}
              onClose={() => setMoving(undefined)}
              onMove={(position) => {
                move(moving.items, position);
                setMoving(undefined);
              }}
            />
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
          {archive && problem.visibility === 'PUBLIC' ? (
            <TestDataConfirmation
              action="导入"
              description={archiveDescription}
              limits={dataLimits}
              disabled={!canImport || archiveIsStale}
              onCancel={() => setArchive(undefined)}
              onConfirm={(review) => startUpload(archive.file, archive.baseDigest, review)}
            />
          ) : (
            <ConfirmationDialog
              open={!!archive}
              onOpenChange={(next) => {
                if (!next) setArchive(undefined);
              }}
              title={problem.testData ? '替换测试数据' : '导入测试数据'}
              description={
                archiveDescription +
                (problem.testData && !archiveIsStale && !archiveBlockedReason
                  ? '内容变化后需重新设置运行限制。'
                  : '')
              }
              confirmLabel="确认导入"
              confirmDisabled={!canImport || archiveIsStale}
              onConfirm={() => {
                if (archive && canImport && !archiveIsStale)
                  startUpload(archive.file, archive.baseDigest);
              }}
            />
          )}
        </>
      )}
      {confirmation === 'public-save' ? (
        <TestDataConfirmation
          action="保存"
          description={`${scope ?? ''}。${emptyOutputs ? `${emptyOutputs} 组未填输出，将保存为空文件。` : ''}`}
          limits={dataLimits}
          disabled={!canSave || problem.visibility !== 'PUBLIC'}
          onCancel={() => setConfirmation(undefined)}
          onConfirm={saveDraft}
        />
      ) : (
        <ConfirmationDialog
          confirmDisabled={busy}
          open={open && confirmation !== undefined}
          onOpenChange={(next) => {
            if (!next) setConfirmation(undefined);
          }}
          title="放弃测试数据修改"
          description="当前未保存的文件修改将丢失。"
          confirmLabel="放弃修改"
          onConfirm={async () => {
            if (conflict || confirmation === 'reload') await refresh();
            resetDraft();
          }}
        />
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
