import {
  Alert,
  Button,
  ButtonGroup,
  buttonVariants,
  CloseButton,
  cn,
  Dropdown,
  Label,
  Modal,
  Separator,
  Skeleton,
  Spinner,
  Toolbar,
  Typography,
} from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  Archive,
  ArrowLeft,
  CloudCheck,
  CodeXml,
  Columns2,
  Database,
  Download,
  ExternalLink,
  FileText,
  FlaskConical,
  Gauge,
  Globe,
  Keyboard,
  Lock,
  MoreHorizontal,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  memo,
  type ReactNode,
  useDeferredValue,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { CopyButton } from '@/components/copy-button';
import { RequestState } from '@/components/request-state';
import { ObjectPath } from '@/features/admin-navigation/object-path';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AdminProblem, PublishCheck, PublishCheckItem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import {
  type AuthoringPlan,
  type AuthoringProposal,
  listAuthoringJobs,
} from '../api/authoring-api';
import { packageUrl } from '../api/problem-package-api';
import { archiveProblem, deleteProblem, getAdminProblem, problemKeys } from '../api/problems-api';
import { useProblemCalibration } from '../hooks/use-problem-calibration';
import { useProblemPublication } from '../hooks/use-problem-publication';
import { useStatementPreview } from '../hooks/use-statement-preview';
import { useTestDataLimits } from '../hooks/use-test-data-limits';
import { useTestDataUpload } from '../hooks/use-test-data-upload';
import { useWorkbenchMedia } from '../hooks/use-workbench-media';
import {
  moveBetweenFields,
  useWorkbenchStage,
  type WorkbenchStage,
} from '../hooks/use-workbench-stage';
import { type AnswerDraft, newAnswerDraft } from '../lib/answer-plan';
import { readPlan } from '../lib/build-plan';
import {
  getEffectivePublishCheck,
  getPublishCheckLanguage,
  hasLocalLanguageIssue,
  type PublishContentField,
  publishContentLabels,
} from '../lib/publish-check-status';
import { type AuthoringView, ProblemAuthoringDialog } from './problem-authoring-dialog';
import { ProblemBasicFields, ProblemBasicHeader } from './problem-basic-fields';
import { ProblemLanguagesEditor } from './problem-languages-editor';
import { ProblemLimitsPanel } from './problem-limits-panel';
import { ProblemStatement } from './problem-statement';
import { ProblemStatementPreview } from './problem-statement-preview';
import { ConfirmationDialog, PublishPanel } from './problem-workbench-dialogs';
import { StatementConflictDialog } from './statement-conflict-dialog';
import {
  type TestDataActivity,
  TestDataPanel,
  type TestDataSaveHandle,
  type TestDataSaveState,
} from './test-data-panel';
import { canKeepWorkbenchDraft, useProblemWorkbenchSave } from './use-problem-workbench-save';
import { WorkbenchKeyboardHelp } from './workbench-keyboard-help';

/** 题面是默认编辑区。公开复核和出题工具均可通过地址直接进入。 */
export type ProblemWorkbenchPanel = Exclude<WorkbenchStage, 'basics'> | 'authoring';

type SavedReference = { languageId: string; source: string; target: 'answers' | 'calibration' };

const testDataStatus = {
  uploading: { hint: '上传中', reason: '正在上传并检查 ZIP，请稍候。' },
  reading: { hint: '读取中', reason: '正在读取测试点文件，请稍候。' },
  saving: { hint: '保存中', reason: '正在保存测试数据，请稍候。' },
  dirty: { hint: '未保存', reason: '测试数据尚未保存，请先保存或放弃修改。' },
};

function publishedStatus(check: PublishCheck | undefined, error: string | undefined) {
  if (error) return { note: '检查失败', color: 'text-warning-soft-foreground' };
  if (!check) return { note: '正在核对', color: 'text-muted' };
  if (check.languages?.length) {
    if (!check.languages.some((row) => row.ready)) {
      return { note: '暂不可作答', color: 'text-warning-soft-foreground' };
    }
  } else if (!check.ready) {
    // 旧服务不返回逐语言结果，公开检查失败不一定表示无人可作答。
    return { note: '作答状态待确认', color: 'text-muted' };
  }
  return { note: '', color: 'text-success-soft-foreground' };
}

// 键入时先更新编辑器。仅在延迟值变化后才重新解析分屏预览的 Markdown。
const LiveStatement = memo(ProblemStatement);

export function AdminProblemWorkbench({
  problemId,
  panel,
  onPanelChange,
}: {
  problemId: string;
  panel: ProblemWorkbenchPanel | undefined;
  onPanelChange: (panel: ProblemWorkbenchPanel | undefined) => void;
}) {
  const problem = useQuery({
    queryKey: problemKeys.adminProblem(problemId),
    queryFn: async ({ signal }) => {
      // 同一轮导航中可能马上取消订阅，只为仍打开的工作台读取完整题目。
      await Promise.resolve();
      signal.throwIfAborted();
      return getAdminProblem(problemId, signal);
    },
    // 离开工作台就丢弃旧详情。新建题仍直接使用创建接口返回的完整快照。
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  if (problem.isPending) {
    return (
      <div role="status" className="grid gap-6 py-3">
        <span className="sr-only">正在恢复题目工作台…</span>
        <div className="flex items-center justify-between">
          <Skeleton className="h-6 w-1/3 rounded-lg" />
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
        <div className="grid max-w-sm grid-cols-3 gap-2">
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-9 rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-10 w-3/5 rounded-lg" />
        <Skeleton className="h-44 rounded-xl" />
        <div className="grid gap-4">
          <Skeleton className="h-32 rounded-xl" />
          <Skeleton className="h-32 rounded-xl" />
        </div>
      </div>
    );
  }

  // 临时读错保留当前账号的编辑现场。权限或资源失效时卸载编辑器。
  const keepEditor = !!problem.data && canKeepWorkbenchDraft(problem.error);
  return (
    <>
      {problem.isError && (
        <div className="py-13">
          <RequestState
            variant="error"
            size="page"
            title={keepEditor ? '暂时无法核对最新题目' : '工作台无法加载'}
            action={
              <Button
                variant="outline"
                isPending={problem.isFetching}
                onPress={() => void problem.refetch()}
                size="lg"
              >
                <RotateCcw aria-hidden="true" />
                重新加载
              </Button>
            }
          >
            {keepEditor
              ? '未提交的内容仍在本页。重新加载只会读取最新状态，不会重复保存。'
              : apiErrorMessage(problem.error, '没有覆盖本地数据，请检查权限或链接。')}
          </RequestState>
        </div>
      )}
      {problem.data && (!problem.isError || keepEditor) && (
        <WorkbenchEditor
          key={problem.data.id}
          problem={problem.data}
          readFailed={problem.isError}
          panel={panel}
          onPanelChange={onPanelChange}
        />
      )}
    </>
  );
}

// 基础信息、语言配置分开编辑，共用一次保存会话。数据、标定和发布通过 URL 切换。
// 保存策略：私有题目停止输入后自动保存；已公开题目的修改保存后立即生效，因此改为手动保存（或 ⌘S）确认。
function WorkbenchEditor({
  problem,
  readFailed,
  panel,
  onPanelChange,
}: {
  problem: AdminProblem;
  readFailed: boolean;
  panel: ProblemWorkbenchPanel | undefined;
  onPanelChange: (panel: ProblemWorkbenchPanel | undefined) => void;
}) {
  const expectedUserId = useAdminId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { list } = useSearch({ from: '/admin/problems/$problemId' });
  const ids = useId();
  const titleId = `${ids}-title`;
  const statementId = `${ids}-statement`;
  const samplesId = `${ids}-samples`;
  const languagesId = `${ids}-languages`;
  const dataId = `${ids}-data`;
  const calibrationId = `${ids}-calibration`;
  const publishId = `${ids}-publish`;
  const wide = useWorkbenchMedia('(min-width: 1152px)');
  const calibrationLanguage = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const statementError = useRef<HTMLDivElement>(null);
  const languageError = useRef<HTMLDivElement>(null);
  const focusEmptyStatement =
    useWorkbenchMedia('(pointer: fine)') &&
    !panel &&
    problem.visibility === 'PRIVATE' &&
    !problem.statementMarkdown?.trim();
  const [keyboardHelp, setKeyboardHelp] = useState(false);
  const [toolTrail, setToolTrail] = useState<ProblemWorkbenchPanel[]>([]);
  const previousTool = toolTrail.at(-1);
  const [answerTool, setAnswerTool] = useState(false);
  const activePanel = panel === 'authoring' ? (answerTool ? 'test-data' : previousTool) : panel;
  const stage = activePanel && activePanel !== 'authoring' ? activePanel : 'basics';
  const basic = stage === 'basics';
  const configuring = stage === 'languages';
  const checkOrigin = useRef<string | null>(null);
  const { formRef, openStage, locateField, rememberEditor, focusOnArrival, titleInView } =
    useWorkbenchStage(stage, languagesId, openPanel);
  const [livePreview, setLivePreview] = useState(false);
  const split = wide && livePreview && basic;
  const [confirming, setConfirming] = useState<'archive' | 'delete' | 'unpublish'>();
  const [driverStatus, setDriverStatus] = useState<string>();
  const [hasBuildDraft, setHasPlanDraft] = useState(false);
  const [pendingReference, setPendingReference] = useState<SavedReference>();
  const [answerDraft, setAnswerDraft] = useState<AnswerDraft>();
  const [appliedInputs, setAppliedInputs] = useState<{
    cases: AnswerDraft['cases'];
    digest: string;
  }>();
  const [updateDraft, setUpdateDraft] = useState<AnswerDraft>();
  const [updatingOutputs, setUpdatingOutputs] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const jobs = useQuery({
    queryKey: [...problemKeys.adminProblem(problem.id), 'authoring', 'list'],
    queryFn: ({ signal }) => listAuthoringJobs(problem.id, signal),
    enabled:
      panel === 'authoring' ||
      (problem.status === 'ACTIVE' &&
        problem.visibility === 'PRIVATE' &&
        (configuring || stage === 'test-data' || moreOpen)),
    refetchInterval: ({ state }) =>
      panel === 'authoring' &&
      state.data?.items.some(({ status }) => status === 'QUEUED' || status === 'RUNNING')
        ? 1500
        : false,
    staleTime: 0,
    retry: false,
  });
  const capabilities = jobs.data?.capabilities;
  const [editedPlan, setPlan] = useState<AuthoringPlan | string>();
  const [authoringView, setAuthoringView] = useState<AuthoringView>('jobs');
  // 追加、编辑或删除输入都会产生新数组。只切换选中的测试点不会改变输入。
  const hasInputDraft =
    !!answerDraft?.cases.length &&
    (answerDraft.cases !== appliedInputs?.cases ||
      appliedInputs.digest !== problem.testData?.digest);
  const hasAnswerSettings = [answerDraft, updateDraft].some(
    (draft) => draft && (Object.values(draft.sources).some(Boolean) || draft.limitsEdited),
  );
  const hasPlanDraft = hasBuildDraft || hasInputDraft || hasAnswerSettings;
  const [hasMaterialDraft, setHasMaterialDraft] = useState(false);
  const [hasProgramDraft, setHasProgramDraft] = useState(false);
  const [hasProposalDraft, setHasProposalDraft] = useState(false);
  const [hasPendingInputs, setHasPendingInputs] = useState(false);
  const fromReview = useRef<ProblemWorkbenchPanel | undefined>(undefined);
  const [dataChanges, setDataChanges] = useState<string>();
  const hasTestDataDraft = dataChanges !== undefined;
  const [dataActivity, setDataActivity] = useState<TestDataActivity>();
  const dataSave = useRef<TestDataSaveHandle>(null);
  const [dataSaveState, setDataSaveState] = useState<TestDataSaveState>();

  function openPanel(next: ProblemWorkbenchPanel | undefined) {
    checkOrigin.current = null;
    setToolTrail([]);
    onPanelChange(next);
  }

  function openPrerequisite(next: ProblemWorkbenchPanel | undefined) {
    if (panel && panel !== next) setToolTrail((trail) => [...trail, panel]);
    onPanelChange(next);
  }

  function returnToPreviousTool() {
    if (!previousTool) return;
    if (previousTool === 'publish') {
      const origin = checkOrigin.current;
      focusOnArrival(() => {
        const items = document.querySelectorAll<HTMLElement>('[data-check-origin]');
        return Array.from(items).find((item) => item.dataset.checkOrigin === origin) ?? null;
      });
      checkOrigin.current = null;
    }
    setToolTrail((trail) => trail.slice(0, -1));
    onPanelChange(previousTool);
  }
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: problemKeys.admin }),
      queryClient.invalidateQueries({ queryKey: problemKeys.detail(problem.slug) }),
      queryClient.invalidateQueries({ queryKey: problemKeys.readyLanguages(problem.slug) }),
    ]);
  };

  const publication = useProblemPublication(problem, refresh);
  const calibration = useProblemCalibration(problem, publication.check, async () => {
    dataLimits.dismiss();
    await refresh();
  });
  const dataLimits = useTestDataLimits(problem, calibration, refresh);
  const upload = useTestDataUpload(problem.id, refresh, dataLimits.finish);
  const savingData = upload.isUploading || dataActivity === 'saving';
  const {
    form,
    formValues,
    previewDraft,
    saveLabel,
    saveSubject,
    title,
    titleInvalid,
    draftIssues,
    sampleBlockReason,
    editable,
    isPublic,
    autosave,
    hasUnsavedEdits,
    hasUnsavedContent,
    unsavedReason,
    isSaving,
    saveError,
    conflict,
    languageSaveFailure,
    requestSave,
    confirmLeave,
    lastSavedAt,
    languageEditor,
    languageProblem,
    setComposing,
    composing,
    blockLanguageSave,
    setLanguagesDirty,
    blocker,
    allocateSampleEditorId,
    markChanged,
    comparison,
    localDraft,
  } = useProblemWorkbenchSave(
    problem,
    calibration.hasReferenceSource,
    savingData ||
      hasTestDataDraft ||
      hasMaterialDraft ||
      hasPlanDraft ||
      hasProgramDraft ||
      hasProposalDraft ||
      hasPendingInputs ||
      calibration.hasLimitsDraft,
    !readFailed && (basic || configuring),
    readFailed,
  );
  const currentCheck = publication.isChecking || savingData ? undefined : publication.check;
  const check = getEffectivePublishCheck(currentCheck, draftIssues);
  const selectedCheck = !publication.checkError
    ? currentCheck?.languages?.find((row) => row.languageId === calibration.language.id)
    : undefined;

  const dataState = upload.isUploading
    ? 'uploading'
    : (dataActivity ?? (hasTestDataDraft ? 'dirty' : undefined));
  const dataBlock = dataState && testDataStatus[dataState];
  const savingFrom = useRef<WorkbenchStage | undefined>(undefined);
  // 原保存按钮随提示一起移除时，将键盘焦点交给下一步，不打断已切换分区的用户。
  useLayoutEffect(() => {
    if (dataState === 'saving') {
      savingFrom.current ??= stage;
      return;
    }
    if (!savingFrom.current) return;
    if (
      savingFrom.current !== stage ||
      dataState ||
      readFailed ||
      document.activeElement !== document.body
    ) {
      savingFrom.current = undefined;
      return;
    }
    // 首次保存可能先结束，再收到题目详情和首份限制。此时选择框仍不可用，保留焦点交接。
    if (calibration.readingLimits || (stage === 'calibration' && !problem.testData)) return;
    savingFrom.current = undefined;
    if (stage === 'calibration') calibrationLanguage.current?.focus({ preventScroll: true });
    if (stage === 'publish')
      document
        .querySelector<HTMLElement>('[data-publication-summary]')
        ?.focus({ preventScroll: true });
  }, [dataState, stage, readFailed, problem.testData, calibration.readingLimits]);
  const dependencyBlock = unsavedReason ?? dataBlock?.reason;
  const override = calibration.override;
  const revokeBlocked =
    !editable || !!dependencyBlock || calibration.isRunning || calibration.hasLimitsDraft;
  const dataNotice = dataBlock && (
    <Alert
      status={dataState === 'dirty' ? 'warning' : 'default'}
      className="flex-wrap items-center gap-x-2 gap-y-2"
      data-test-data-notice
    >
      <Alert.Indicator>
        {dataState === 'dirty' ? (
          <Database aria-hidden className="size-4" />
        ) : (
          <Spinner size="sm" color="current" />
        )}
      </Alert.Indicator>
      <Alert.Content className="h-auto min-w-0 flex-1 basis-40">
        <Alert.Title role="status">
          {dataState === 'dirty' ? '测试数据尚未保存' : dataBlock.reason}
        </Alert.Title>
        {dataChanges && <Alert.Description>{dataChanges}</Alert.Description>}
        {dataState === 'dirty' && dataSaveState && dataSaveState.emptyOutputs > 0 && (
          <Alert.Description>
            {dataSaveState.emptyOutputs} 组未填输出，将保存为空文件。
          </Alert.Description>
        )}
        {dataState === 'dirty' && dataSaveState?.error && (
          <Alert.Description role="alert" className="wrap-anywhere">
            {dataSaveState.error}
          </Alert.Description>
        )}
      </Alert.Content>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onPress={() => resolveCheck('TEST_DATA')}>
          <ArrowLeft aria-hidden className="hidden sm:block" />
          返回测试数据
        </Button>
        {dataState === 'dirty' && dataSaveState && dataSaveState.count > 0 && (
          <Button
            size="sm"
            isDisabled={!dataSaveState.canSave || !!unsavedReason}
            onPress={() => dataSave.current?.requestSave()}
          >
            保存 {dataSaveState.count} 组并继续
          </Button>
        )}
      </div>
    </Alert>
  );
  const activePlan =
    stage === 'calibration' && typeof editedPlan === 'string'
      ? readPlan(editedPlan).data
      : typeof editedPlan === 'string'
        ? undefined
        : editedPlan;
  const planSource = activePlan?.languages.find(
    (item) => item.languageId === calibration.language.id,
  )?.referenceSource;

  const adoptProposal = (proposal: AuthoringProposal) => {
    form.setFieldValue('title', proposal.title);
    form.setFieldValue('statementMarkdown', proposal.statementMarkdown);
    form.setFieldValue('inputDescriptionMarkdown', proposal.inputDescriptionMarkdown);
    form.setFieldValue('outputDescriptionMarkdown', proposal.outputDescriptionMarkdown);
    form.setFieldValue('constraintsMarkdown', proposal.constraintsMarkdown);
    form.setFieldValue(
      'samples',
      proposal.samples.map((sample) => ({
        editorId: allocateSampleEditorId(),
        input: sample.input,
        output: sample.output,
        explanationMarkdown: sample.explanationMarkdown ?? null,
      })),
    );
    languageEditor.current?.stage(proposal.languages);
    markChanged();
  };

  const archive = useMutation({
    mutationFn: () => archiveProblem(expectedUserId, problem.id, problem.rowVersion),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => deleteProblem(expectedUserId, problem.id, problem.rowVersion),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: problemKeys.admin });
      await navigate({ to: '/admin/problems', search: list ?? { page: 1, q: '', status: 'ALL' } });
    },
  });

  const goToField = (target: HTMLElement | null) => {
    if (!target) return;
    if (panel === 'publish') {
      focusOnArrival(() => target);
      openPrerequisite(target.id === languagesId ? 'languages' : undefined);
    } else locateField(target);
  };

  const contentFieldIds: Record<PublishContentField, string> = {
    title: titleId,
    statementMarkdown: statementId,
    inputDescriptionMarkdown: `${ids}-inputDescriptionMarkdown`,
    outputDescriptionMarkdown: `${ids}-outputDescriptionMarkdown`,
  };

  function inspectNodes(nodeLanguage?: string) {
    void navigate({ to: '/admin', search: { problemId: problem.id, list, nodeLanguage } });
  }

  const resolveCheck = (code: PublishCheckItem['code'], target?: PublishContentField | number) => {
    if (panel === 'publish') checkOrigin.current = code;
    if (code === 'TEST_DATA') openPrerequisite('test-data');
    else if (code === 'CALIBRATION') {
      calibration.switchMode(false);
      const candidate =
        currentCheck && getPublishCheckLanguage(currentCheck, problem.allowedLanguages);
      const hasLimit = calibration.languageLimits?.some(
        (limit) => limit.languageId === candidate?.id && limit.limitSource,
      );
      calibration.selectLanguage(candidate && hasLimit ? candidate.id : calibrationTarget.id);
      openPrerequisite('calibration');
    } else if (code === 'ONLINE_JUDGE_NODE') inspectNodes();
    else if (code === 'SAMPLES') {
      const ordinal = typeof target === 'number' ? target : draftIssues.emptySampleOrdinals[0];
      const sample = ordinal === undefined ? undefined : formValues.samples[ordinal - 1];
      const field = sample
        ? document
            .getElementById(`${samplesId}-${sample.editorId}`)
            ?.querySelector<HTMLElement>('[role="textbox"]')
        : document.getElementById(`${samplesId}-add`);
      goToField(field ?? document.getElementById(samplesId));
    } else if (code === 'LANGUAGE') goToField(document.getElementById(languagesId));
    else if (code === 'CONTENT') {
      const field = typeof target === 'string' ? target : draftIssues.missingFields[0];
      if (field) goToField(document.getElementById(contentFieldIds[field]));
    }
  };

  const showPublishReceipt = isPublic && publication.justPublished && !hasUnsavedEdits;
  const publicationBlock =
    dependencyBlock ??
    (calibration.isRunning
      ? '正在更新运行限制…'
      : calibration.hasLimitsDraft
        ? '请先保存或放弃运行限制草稿。'
        : undefined);
  const readyToPublish = check?.ready && !publication.checkError && !publicationBlock;
  const incompleteContent = draftIssues.missingFields.length;
  const incompleteSamples = !draftIssues.hasSamples || draftIssues.emptySampleOrdinals.length > 0;
  const missingBasics = [
    ...draftIssues.missingFields.map((field) => ({
      name: publishContentLabels[field],
      resolve: () => resolveCheck('CONTENT', field),
    })),
    ...(!draftIssues.hasSamples
      ? [{ name: '样例', resolve: goToSamples }]
      : draftIssues.emptySampleOrdinals.map((ordinal) => ({
          name: `样例 ${ordinal}`,
          resolve: () => resolveCheck('SAMPLES', ordinal),
        }))),
  ];
  const missingCount = `缺 ${missingBasics.length} 项`;
  const incompleteLanguages = problem.allowedLanguages.every((language) =>
    hasLocalLanguageIssue(problem.codeMode, language),
  );
  const calibrationTarget = calibration.baseLanguage;

  function repairLanguage(id: string, action: 'configure' | 'calibrate' | 'base') {
    checkOrigin.current = action === 'base' ? 'CALIBRATION' : id;
    if (action === 'configure') {
      languageEditor.current?.selectForRepair(id);
      focusOnArrival(() => {
        const section = document.getElementById(languagesId);
        return (
          section?.querySelector<HTMLElement>('[data-driver-editor] [role="textbox"]') ?? section
        );
      });
      openPrerequisite('languages');
    } else {
      calibration.switchMode(false);
      calibration.selectLanguage(id, action === 'base' ? 'BASE' : undefined);
      focusOnArrival(() => calibrationLanguage.current);
      openPrerequisite('calibration');
    }
  }

  function goToSamples() {
    if (editable && incompleteSamples) resolveCheck('SAMPLES');
    else goToField(document.getElementById(samplesId));
  }

  function transferReference({ languageId, source, target }: SavedReference) {
    if (target === 'calibration') {
      if (calibration.isRunning) return;
      calibration.selectLanguage(languageId);
      calibration.switchMode(true);
      calibration.setReferenceSource(source, languageId);
      openPrerequisite('calibration');
    } else {
      const draft = answerDraft ?? newAnswerDraft(languageId);
      setAnswerDraft({ ...draft, languageId, sources: { ...draft.sources, [languageId]: source } });
      setUpdatingOutputs(false);
      setAnswerTool(true);
      setAuthoringView('answers');
      openPrerequisite('authoring');
    }
  }

  function loadSavedProgram(languageId: string, source: string, target: SavedReference['target']) {
    const current =
      target === 'answers' ? answerDraft?.sources[languageId] : calibration.sourceFor(languageId);
    const requested = { languageId, source, target };
    if (current && current !== source) setPendingReference(requested);
    else transferReference(requested);
  }

  function openLanguageCalibration(id: string, benchmark = false) {
    calibration.switchMode(benchmark);
    calibration.selectLanguage(
      problem.allowedLanguages.some((language) => language.id === id) ? id : calibrationTarget.id,
    );
    if (toolTrail.includes('publish')) {
      setToolTrail(['publish']);
      onPanelChange('calibration');
    } else openPanel('calibration');
  }
  function reviewProblem() {
    if (panel === 'publish') {
      openPanel(fromReview.current);
      return;
    }
    if (returningToReview) {
      returnToPreviousTool();
      return;
    }
    if (stage === 'calibration' && !dataBlock)
      focusOnArrival(() => document.querySelector<HTMLElement>('[data-publication-summary]'));
    fromReview.current = panel === 'authoring' ? previousTool : panel;
    openPanel('publish');
  }
  const returningToReview = previousTool === 'publish' && panel !== 'authoring';
  const publishLabel = (returningToReview ? '返回' : '') + (isPublic ? '公开设置' : '公开检查');
  const published = publishedStatus(currentCheck, publication.checkError);
  const publishedLabel = published.note ? `已公开 · ${published.note}` : '已公开';
  const publicLinkLabel = published.note ? `查看已公开题面，${published.note}` : '查看已公开题面';
  const limitsDone = calibration.benchmark ? !!calibration.resultMessage : calibration.unchanged;
  const emphasizeReview =
    stage !== 'publish' &&
    !publicationBlock &&
    (stage === 'calibration' ? limitsDone : !isPublic && readyToPublish && stage !== 'test-data');
  function openAuthoring(view: AuthoringView) {
    setUpdatingOutputs(false);
    setAnswerTool(false);
    setAuthoringView(view);
    openPrerequisite('authoring');
  }
  const calibrationStatus =
    dataBlock?.reason ??
    (!problem.testData
      ? '等待测试数据'
      : calibration.isRunning
        ? '正在更新'
        : calibration.hasLimitsDraft
          ? '有未保存的限制'
          : calibration.readingLimits
            ? '读取中'
            : !calibration.languageLimits
              ? '待确认'
              : calibration.languageLimits.some((item) => item.limitSource)
                ? '已设置'
                : '未设置');
  function goToStep(id: string) {
    if (id === dataId) openPanel('test-data');
    else if (id === calibrationId) openPanel('calibration');
    else if (id === languagesId) {
      openStage('languages', configuring ? document.getElementById(languagesId) : undefined);
    } else if (!basic) {
      openStage('basics');
    } else if (editable && incompleteContent) {
      resolveCheck('CONTENT');
    } else if (editable && incompleteSamples) {
      resolveCheck('SAMPLES');
    } else goToField(document.getElementById(titleId));
  }
  const currentStep = {
    basics: titleId,
    languages: languagesId,
    'test-data': dataId,
    calibration: calibrationId,
    publish: publishId,
  }[stage];
  const steps = [
    {
      icon: FileText,
      label: '题面',
      id: titleId,
      status: missingBasics.length
        ? `${missingCount} · ${missingBasics.map((item) => item.name).join('、')}`
        : '已填写',
    },
    {
      icon: Database,
      label: '测试数据',
      shortLabel: '数据',
      id: dataId,
      status:
        dataBlock?.reason ?? (problem.testData ? `${problem.testData.testcaseCount} 组` : '待准备'),
    },
    {
      icon: Gauge,
      label: '运行限制',
      shortLabel: '限制',
      id: calibrationId,
      status: calibrationStatus,
    },
  ];

  const deferredStatement = useDeferredValue(split ? (previewDraft ?? problem) : problem);

  const { previewRef, followField } = useStatementPreview(split ? deferredStatement : undefined);

  const navigation = (
    <nav
      aria-label="工作台分区"
      className="studio-index"
      onKeyDownCapture={(event) => {
        const previous = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
        if (!previous && event.key !== 'ArrowDown' && event.key !== 'ArrowRight') return;
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('.studio-steps button'),
        );
        const position = buttons.findIndex((item) => item === event.target);
        if (position < 0) return;
        event.preventDefault();
        event.stopPropagation();
        buttons[(position + buttons.length + (previous ? -1 : 1)) % buttons.length]?.focus();
      }}
    >
      <Toolbar
        aria-label="出题步骤"
        orientation="horizontal"
        className="studio-steps @container/steps"
        data-stage={stage}
      >
        {steps.map((step) => {
          const chooseField = basic && editable && step.id === titleId && missingBasics.length > 1;
          const button = (
            <Button
              key={step.id}
              fullWidth
              variant="ghost"
              className={cn(
                'text-muted hover:text-foreground aria-[current]:text-foreground min-w-0 justify-center gap-1.5 px-0 text-sm focus-visible:ring-inset aria-[current]:font-semibold',
                step.id === dataId &&
                  dataBlock &&
                  'flex-col gap-0 leading-4 @xs/steps:flex-row @xs/steps:gap-1 @xs/steps:[&_svg]:hidden',
              )}
              aria-label={step.label}
              {...(step.id === currentStep ? { 'aria-current': 'location' as const } : {})}
              aria-describedby={step.id + '-status'}
              render={(props) => <button {...props} title={step.label + ' · ' + step.status} />}
              {...(!chooseField && { onPress: () => goToStep(step.id) })}
            >
              <step.icon className="hidden size-4 @xs/steps:block" aria-hidden />
              {step.shortLabel ? (
                <>
                  <span className="@max-[12rem]/steps:hidden">{step.label}</span>
                  <span className="@[12rem]/steps:hidden">{step.shortLabel}</span>
                </>
              ) : (
                <span>{step.label}</span>
              )}
              {step.id === dataId && dataBlock && (
                <span aria-hidden className="text-warning-soft-foreground text-xs">
                  {dataBlock.hint}
                </span>
              )}
              <span id={step.id + '-status'} hidden>
                {step.status}
              </span>
            </Button>
          );
          if (!chooseField) return button;
          return (
            <Dropdown key={step.id}>
              {button}
              <Dropdown.Popover placement="bottom start">
                <Dropdown.Menu aria-label="待补齐的题面">
                  {missingBasics.map((item) => (
                    <Dropdown.Item
                      id={item.name}
                      key={item.name}
                      textValue={item.name}
                      // 菜单关闭会先归还焦点到步骤按钮，再将光标交给本次选择的字段。
                      onAction={() => {
                        window.requestAnimationFrame(item.resolve);
                      }}
                    >
                      <Label>{item.name}</Label>
                    </Dropdown.Item>
                  ))}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          );
        })}
      </Toolbar>
      <Button
        size="sm"
        variant={configuring ? 'secondary' : 'ghost'}
        className="ml-auto shrink-0 gap-1 max-sm:px-2"
        aria-label="程序配置"
        {...(configuring ? { 'aria-current': 'location' as const } : {})}
        render={(props) => <button {...props} title={driverStatus ?? '起始代码、驱动与标准程序'} />}
        onPress={() => goToStep(languagesId)}
      >
        <CodeXml aria-hidden className="size-4" />
        <span className="@max-sm:sr-only">程序配置</span>
        {incompleteLanguages && (
          <span className="text-warning-soft-foreground @max-[15rem]:sr-only">待补齐</span>
        )}
      </Button>
    </nav>
  );

  const workspace = (
    <div
      className="studio-workbench @container/workbench flex min-h-full min-w-0 flex-col"
      inert={readFailed}
      hidden={readFailed}
    >
      <div className="studio-header @container">
        <div className="studio-bar">
          <ObjectPath titleInView={titleInView}>
            <h1
              aria-current="page"
              title={problem.slug}
              className={cn('truncate font-semibold', titleInView && 'sr-only')}
            >
              {title || problem.title}
            </h1>
          </ObjectPath>
          <div className="ml-auto flex shrink-0 items-center @sm:gap-1">
            {isPublic && editable ? (
              <Link
                to="/problems/$slug"
                params={{ slug: problem.slug }}
                target="_blank"
                rel="noopener"
                aria-label={publicLinkLabel}
                title={publicLinkLabel}
                className={buttonVariants({
                  variant: 'ghost',
                  size: 'sm',
                  isIconOnly: true,
                  class: cn('@2xl:w-auto @2xl:px-3', published.color),
                })}
              >
                <ExternalLink aria-hidden className="size-3.5" />
                <span className="hidden @2xl:inline">{publishedLabel}</span>
              </Link>
            ) : (
              <span className="text-muted mr-1 flex shrink-0 items-center gap-1.5 text-xs @lg:pr-2">
                {editable ? (
                  <Lock aria-hidden className="size-3.5" />
                ) : (
                  <Archive aria-hidden className="size-3.5" />
                )}
                <span className={editable ? '@max-lg:sr-only' : undefined}>
                  {editable ? '私有' : '已归档'}
                </span>
              </span>
            )}
            {editable && (basic || configuring || hasUnsavedEdits || isSaving) && (
              <SaveStatus
                subject={saveSubject}
                autosave={autosave}
                isDirty={hasUnsavedEdits}
                isSaving={isSaving}
                onErrorClick={
                  saveError || languageSaveFailure
                    ? () => {
                        const problemAlert = statementError.current ?? languageError.current;
                        problemAlert?.focus({ preventScroll: true });
                        problemAlert?.scrollIntoView({ block: 'center' });
                      }
                    : undefined
                }
                titleInvalid={titleInvalid}
                lastSavedAt={lastSavedAt}
              />
            )}
            {autosave || !editable || (!basic && !configuring && !hasUnsavedEdits) ? null : (
              <Button
                size="sm"
                isIconOnly
                variant={hasUnsavedEdits ? 'primary' : 'outline'}
                className={cn(
                  '@2xl:w-auto @2xl:px-3',
                  hasUnsavedEdits &&
                    !saveError &&
                    !languageSaveFailure &&
                    '@[15rem]:w-auto @[15rem]:px-2',
                )}
                aria-label={saveLabel}
                render={(props) => <button {...props} title={sampleBlockReason ?? saveLabel} />}
                {...(basic || configuring ? { 'aria-keyshortcuts': 'Meta+S Control+S' } : {})}
                isDisabled={
                  !hasUnsavedEdits || titleInvalid || !!sampleBlockReason || isSaving || conflict
                }
                isPending={isSaving}
                onPress={requestSave}
              >
                {isSaving ? <Spinner size="sm" color="current" /> : <Save aria-hidden="true" />}
                <span className="hidden @2xl:inline">{saveLabel}</span>
                {hasUnsavedEdits && !saveError && !languageSaveFailure && (
                  <span className="@max-[15rem]:hidden @2xl:hidden">保存生效</span>
                )}
              </Button>
            )}

            <ButtonGroup size="sm" variant="outline" aria-label="题面视图">
              <ProblemStatementPreview problem={problem} draft={previewDraft} />
              {wide && basic && (
                <Button
                  isIconOnly
                  className="aria-pressed:bg-accent-soft aria-pressed:text-accent-soft-foreground"
                  aria-label={livePreview ? '关闭分屏' : '边写边看'}
                  render={(props) => (
                    <button {...props} title={livePreview ? '关闭分屏' : '边写边看'} />
                  )}
                  aria-pressed={livePreview}
                  onPress={() => setLivePreview(!livePreview)}
                >
                  <Columns2 aria-hidden />
                </Button>
              )}
            </ButtonGroup>
            <Button
              id={publishId}
              variant={emphasizeReview ? 'primary' : 'outline'}
              size="sm"
              isIconOnly
              className="ml-1 @sm:w-auto @sm:px-3"
              aria-label={stage === 'publish' ? '返回编辑' : publishLabel}
              {...(stage === 'publish' ? { 'aria-current': 'location' as const } : {})}
              aria-describedby={publishId + '-status'}
              render={(props) => (
                <button {...props} title={stage === 'publish' ? '返回编辑' : publishLabel} />
              )}
              onPress={reviewProblem}
            >
              {stage === 'publish' || returningToReview ? (
                <ArrowLeft aria-hidden />
              ) : (
                <Globe aria-hidden />
              )}
              <span className="@max-sm:sr-only">
                {stage === 'publish' ? '返回编辑' : publishLabel}
              </span>
            </Button>
            <span id={publishId + '-status'} className="sr-only" role="status" hidden={!isPublic}>
              {isPublic
                ? publishedLabel
                : publication.checkError
                  ? '检查失败'
                  : readyToPublish
                    ? '可以公开'
                    : check
                      ? `已通过 ${check.checks.filter((item) => item.passed).length} / ${check.checks.length}`
                      : '检查中'}
            </span>
            <Dropdown onOpenChange={setMoreOpen}>
              <Button
                ref={more}
                size="sm"
                aria-label="更多操作"
                render={(props) => <button {...props} title="更多操作" />}
                variant="ghost"
                isIconOnly
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
              <Dropdown.Popover placement="bottom end" className="min-w-44">
                <Dropdown.Menu>
                  <Dropdown.Item
                    id="authoring"
                    textValue="自动出题"
                    onAction={() => openAuthoring(authoringView)}
                  >
                    <FlaskConical aria-hidden />
                    <Label>
                      自动出题
                      {hasPlanDraft || hasMaterialDraft || hasProposalDraft ? ' · 有草稿' : ''}
                    </Label>
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="proposal"
                    textValue="AI 提案"
                    isDisabled={isPublic || !editable || capabilities?.ai === false}
                    onAction={() => openAuthoring('proposal')}
                  >
                    <FileText aria-hidden />
                    <Label>AI 提案{capabilities?.ai === false && ' · 未配置'}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="export"
                    textValue={hasUnsavedContent ? '导出已保存题包' : '导出题包'}
                    href={packageUrl(problem.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Download aria-hidden="true" />
                    <Label>{hasUnsavedContent ? '导出已保存题包' : '导出题包'}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="shortcuts"
                    textValue="工作台快捷键"
                    onAction={() => setKeyboardHelp(true)}
                  >
                    <Keyboard aria-hidden="true" />
                    <Label>工作台快捷键</Label>
                  </Dropdown.Item>
                  <Separator />
                  <Dropdown.Item
                    id="archive"
                    textValue="归档题目"
                    variant="danger"
                    isDisabled={hasUnsavedContent || !editable || isPublic}
                    onAction={() => setConfirming('archive')}
                  >
                    <Archive aria-hidden="true" />
                    <Label>归档题目</Label>
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="delete"
                    textValue="删除题目"
                    variant="danger"
                    isDisabled={hasUnsavedContent || problem.publishedAt !== null}
                    onAction={() => setConfirming('delete')}
                  >
                    <Trash2 aria-hidden="true" />
                    <Label>删除题目</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        </div>
        {navigation}
      </div>
      <WorkbenchKeyboardHelp
        editable={editable}
        open={keyboardHelp}
        setOpen={setKeyboardHelp}
        trigger={more}
      />
      {stage !== 'test-data' && !dataState && dataLimits.receipt && (
        <Alert
          status={dataLimits.receipt.complete ? 'success' : 'warning'}
          className="items-center"
        >
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title role="status">{dataLimits.receipt.message}</Alert.Title>
          </Alert.Content>
          {!dataLimits.receipt.complete && stage !== 'calibration' && (
            <Button
              size="sm"
              variant="outline"
              onPress={() => openLanguageCalibration(calibrationTarget.id)}
            >
              核对运行限制
            </Button>
          )}
          <CloseButton aria-label="关闭保存结果" onPress={dataLimits.dismiss} />
        </Alert>
      )}
      <div className="studio" data-preview={split || undefined}>
        <form
          ref={formRef}
          noValidate
          onCompositionStartCapture={() => setComposing(true)}
          onCompositionEndCapture={() => setComposing(false)}
          onBlurCapture={() => setComposing(false)}
          onKeyDownCapture={editable && basic ? moveBetweenFields : undefined}
          onFocusCapture={(event) => {
            rememberEditor(event.target);
            followField(event.target);
          }}
          aria-label={basic ? '题面文档' : '程序配置'}
          data-writing={basic || undefined}
          className={cn(
            'studio-paper',
            basic && '@max-[12rem]/workbench:px-2',
            !basic && !configuring && 'pb-0',
          )}
          onSubmit={(event) => {
            event.preventDefault();
            requestSave();
          }}
        >
          <div className="@container min-w-0">
            {sampleBlockReason && !basic && (
              <p role="alert" className="text-warning-soft-foreground mb-2 text-sm">
                {sampleBlockReason}
                <Button variant="ghost" size="sm" onPress={goToSamples}>
                  返回样例
                </Button>
              </p>
            )}
            {!basic && titleInvalid && editable && (
              <Button
                variant="ghost"
                size="sm"
                className="text-danger-soft-foreground"
                onPress={() => goToField(document.getElementById(titleId))}
              >
                {title.trim() ? '返回题面修改标题' : '返回题面填写标题'}
              </Button>
            )}
            <div data-basic-fields hidden={!basic} className="studio-panel">
              <ProblemBasicHeader
                form={form}
                ids={ids}
                editable={editable}
                onChange={markChanged}
                codeMode={problem.codeMode}
                onSamples={goToSamples}
                incompleteSamples={incompleteSamples}
                samples={formValues.samples}
                onPickSample={(ordinal) => resolveCheck('SAMPLES', ordinal)}
              />
            </div>
            {!editable && (
              <Typography type="body-sm" color="muted" className="mt-2">
                这道题已归档，当前为只读状态
              </Typography>
            )}
            {saveError !== null ? (
              <div
                ref={statementError}
                tabIndex={-1}
                className="bg-danger/10 mt-6 grid grid-cols-1 gap-2 rounded-md p-4 wrap-anywhere"
                role="alert"
              >
                <Typography type="body-sm" weight="medium" className="min-w-0">
                  {conflict ? '服务端已有更新，本地内容仍保留' : '保存失败'}
                </Typography>
                {!conflict && (
                  <Typography type="body-sm" className="text-danger-soft-foreground min-w-0">
                    {apiErrorMessage(saveError, '请检查内容后重试。')}
                  </Typography>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {!conflict && (
                    <Button variant="outline" onPress={requestSave}>
                      <RotateCcw aria-hidden="true" />
                      重试保存
                    </Button>
                  )}
                  <StatementConflictDialog {...comparison} />
                  <CopyButton label="复制本地内容" value={localDraft} />
                </div>
              </div>
            ) : null}

            {languageSaveFailure ? (
              <div
                ref={languageError}
                tabIndex={-1}
                className="bg-danger/10 mt-6 grid grid-cols-1 gap-2 rounded-md p-4 wrap-anywhere"
                role="alert"
              >
                <Typography type="body-sm" weight="medium" className="min-w-0 text-balance">
                  {languageSaveFailure.statementSaved
                    ? isPublic
                      ? '题面已保存并生效，语言配置保存失败'
                      : '题面已保存，语言配置保存失败'
                    : '语言配置保存失败'}
                </Typography>
                <Typography type="body-sm" className="text-danger-soft-foreground min-w-0">
                  {languageSaveFailure.conflict
                    ? '服务端版本已更新，语言草稿仍保留。请核对最新版本后再保存。'
                    : apiErrorMessage(languageSaveFailure.error, '语言草稿仍保留在此页面。')}
                </Typography>
                {languageSaveFailure.conflict ? (
                  <div>
                    <StatementConflictDialog {...comparison} />
                  </div>
                ) : (
                  <div>
                    <Button
                      variant="outline"
                      isDisabled={blockLanguageSave || isSaving}
                      onPress={requestSave}
                    >
                      <RotateCcw aria-hidden="true" />
                      重试保存语言
                    </Button>
                  </div>
                )}
              </div>
            ) : null}

            <div data-basic-fields hidden={!basic} className="studio-panel">
              <ProblemBasicFields
                form={form}
                ids={ids}
                editable={editable}
                onChange={markChanged}
                codeMode={problem.codeMode}
                autosave={autosave}
                focusEmptyStatement={focusEmptyStatement}
                allocateSampleEditorId={allocateSampleEditorId}
                sampleBlockReason={sampleBlockReason}
              />
            </div>
            <div hidden={!configuring} className="studio-panel">
              <ProblemLanguagesEditor
                active={configuring}
                readiness={publication.checkError ? undefined : check?.languages}
                composing={composing}
                sectionId={languagesId}
                problem={languageProblem}
                blocked={blockLanguageSave}
                saveFailed={!!languageSaveFailure}
                onDirtyChange={setLanguagesDirty}
                saveRef={languageEditor}
                onRequestSave={requestSave}
                onCalibrate={openLanguageCalibration}
                buildAvailable={capabilities?.build}
                calibrating={calibration.isRunning}
                onUseReference={loadSavedProgram}
                onProgramDirty={setHasProgramDraft}
                materialsDirty={hasMaterialDraft}
                refresh={refresh}
                tools={
                  <Button size="sm" variant="secondary" onPress={() => openAuthoring('materials')}>
                    <FlaskConical aria-hidden />
                    出题材料{hasMaterialDraft ? ' · 未保存' : ''}
                  </Button>
                }
                onDriverStatus={setDriverStatus}
                onPrepareTestData={() => openPanel('test-data')}
                validatedCalibrations={calibration.validated}
              />
            </div>
          </div>
        </form>

        {split && (
          <aside ref={previewRef} aria-label="题面预览" className="studio-preview">
            <LiveStatement data={deferredStatement} inDialog className="px-0 sm:px-0" />
          </aside>
        )}
      </div>

      <TestDataPanel
        ref={dataSave}
        dataLimits={dataLimits}
        onSaveStateChange={setDataSaveState}
        buildAvailable={capabilities?.build}
        onUpdateAnswers={(cases, updateDigest) => {
          const draft = updateDraft ?? newAnswerDraft(problem.allowedLanguages[0]?.id ?? '');
          setUpdateDraft({ ...draft, cases, selected: 0, updateDigest });
          setUpdatingOutputs(true);
          setAnswerTool(true);
          setAuthoringView('answers');
          openPrerequisite('authoring');
        }}
        open={stage === 'test-data' && !(panel === 'authoring' && answerTool)}
        answerDraft={answerDraft}
        onPendingInputsChange={setHasPendingInputs}
        onActivityChange={setDataActivity}
        returnAction={
          panel === 'test-data' && previousTool === 'calibration'
            ? {
                label: '返回运行限制',
                onReturn: returnToPreviousTool,
              }
            : undefined
        }
        problem={problem}
        blockedReason={unsavedReason}
        refresh={refresh}
        onDirtyChange={setDataChanges}
        isUploading={upload.isUploading}
        uploadMessage={
          upload.replaced && !isPublic
            ? upload.uploadMessage + '测试数据已变化，请重新设置运行限制。'
            : upload.uploadMessage
        }
        onUpload={upload.startUpload}
        onCancelUpload={upload.cancelUpload}
        uploadedDigest={upload.uploadedDigest}
        onGenerate={(next, draft) => {
          setUpdatingOutputs(false);
          setAnswerTool(next === 'answers');
          if (draft) setAnswerDraft(draft);
          setAuthoringView(next);
          openPrerequisite('authoring');
        }}
        onCalibrate={() =>
          previousTool === 'calibration'
            ? returnToPreviousTool()
            : openLanguageCalibration(calibrationTarget.id)
        }
      />
      <ProblemAuthoringDialog
        inline={answerTool}
        open={!readFailed && panel === 'authoring'}
        view={authoringView}
        setView={setAuthoringView}
        jobs={jobs}
        answerDraft={updatingOutputs ? updateDraft : answerDraft}
        setAnswerDraft={updatingOutputs ? setUpdateDraft : setAnswerDraft}
        onInputsApplied={setAppliedInputs}
        editedPlan={editedPlan}
        setPlan={setPlan}
        fromTestData={previousTool === 'test-data'}
        onOpenChange={(open) => {
          if (open) return;
          if (previousTool) returnToPreviousTool();
          else openPanel(undefined);
        }}
        problem={problem}
        check={publication.check}
        blockedReason={dependencyBlock}
        refresh={refresh}
        programDirty={hasProgramDraft}
        onProposalDirty={setHasProposalDraft}
        onPlanDirty={setHasPlanDraft}
        onMaterialsDirty={setHasMaterialDraft}
        onAdopt={adoptProposal}
        onCalibrate={(id) => openLanguageCalibration(id ?? calibrationTarget.id)}
      />
      {stage === 'calibration' && (
        <ProblemLimitsPanel
          readyCount={
            publication.checkError ? undefined : check?.languages?.filter((row) => row.ready).length
          }
          problem={problem}
          calibration={calibration}
          triggerRef={calibrationLanguage}
          limitIssue={
            selectedCheck?.checks.find((item) => item.code === 'CALIBRATION' && !item.passed)
              ?.message
          }
          dataNotice={dataNotice}
          onAddLanguages={(ids) => languageEditor.current?.add(ids)}
          onConfigure={() => goToStep(languagesId)}
          answerSource={
            (updatingOutputs ? updateDraft : answerDraft)?.sources[calibration.language.id]
          }
          planSource={planSource}
          editable={editable}
          blockedReason={dependencyBlock}
          onOpenTestData={() => openPrerequisite('test-data')}
          onRevoke={revokeBlocked ? undefined : override.review}
        />
      )}
      {override.target && (
        <ConfirmationDialog
          open={!readFailed}
          title={`撤销 ${override.target.displayName} 的覆盖`}
          description={
            override.changed
              ? '数据或限制已变化，请关闭并核对当前限制。'
              : `当前为 ${override.target.summary}。撤销后按基准重新推导，无法推导时该语言暂不可提交。${isPublic ? '这会立即影响公开题的新提交。' : ''}历史提交不变。`
          }
          confirmLabel="撤销覆盖"
          confirmDisabled={revokeBlocked || override.changed}
          loading={override.pending}
          onOpenChange={(open) => {
            if (!open) override.close();
          }}
          onConfirm={override.confirm}
        />
      )}
      {stage === 'publish' && (
        <PublishPanel
          problem={problem}
          dataNotice={dataNotice}
          check={check}
          draftIssues={draftIssues}
          codeMode={problem.codeMode}
          languages={problem.allowedLanguages}
          checkPending={publication.isChecking}
          checkFetching={publication.isRefreshingCheck}
          checkError={publication.checkError}
          onRecheck={publication.refreshCheck}
          isPublic={isPublic}
          blockedReason={publicationBlock}
          acting={publication.isChangingVisibility}
          actionError={publication.actionError}
          justPublished={showPublishReceipt}
          onPublish={() => publication.publish()}
          onUnpublish={() => setConfirming('unpublish')}
          languageLimits={calibration.languageLimits}
          calibrating={calibration.isRunning}
          onInspectNodes={inspectNodes}
          onRepairLanguage={repairLanguage}
          onResolve={resolveCheck}
        />
      )}
      <ConfirmationDialog
        open={!readFailed && !!pendingReference}
        title={
          pendingReference?.target === 'answers'
            ? '替换生成答案的标程草稿？'
            : '替换当前标定的参考代码？'
        }
        description={`将载入已保存的 ${problem.allowedLanguages.find((item) => item.id === pendingReference?.languageId)?.displayName ?? ''} 标准程序。当前编辑的代码将被替换，保留测试输入和运行限制。`}
        confirmLabel="替换代码"
        onOpenChange={(open) => {
          if (!open) setPendingReference(undefined);
        }}
        onConfirm={() => {
          if (pendingReference) transferReference(pendingReference);
        }}
      />
      <ConfirmationDialog
        open={!readFailed && confirming === 'unpublish'}
        onOpenChange={(open) => setConfirming(open ? 'unpublish' : undefined)}
        title={`取消公开「${problem.title}」`}
        description="题目将转为私有，其他人无法再查看题面或提交代码。已有提交记录保留。"
        confirmLabel="确认取消公开"
        confirmDisabled={!isPublic || dependencyBlock !== undefined}
        loading={publication.isChangingVisibility}
        onConfirm={async () => {
          await publication.unpublish();
          openPanel(undefined);
        }}
      />
      <ConfirmationDialog
        open={!readFailed && confirming === 'archive'}
        onOpenChange={(open) => setConfirming(open ? 'archive' : undefined)}
        title={`归档题目 ${problem.slug}`}
        description="归档会让整道题退出正常管理流程，之后不能再修改。已公开的题目要先取消公开。"
        confirmLabel="归档题目"
        loading={archive.isPending}
        onConfirm={() => archive.mutateAsync().then(() => undefined)}
      />
      <ConfirmationDialog
        open={!readFailed && confirming === 'delete'}
        onOpenChange={(open) => setConfirming(open ? 'delete' : undefined)}
        title={`删除题目 ${problem.slug}`}
        description="这个动作不可恢复，题面、样例和测试数据一并删除。只有从未公开过的题目允许删除，公开过的只能归档。"
        confirmLabel="永久删除题目"
        loading={remove.isPending}
        onConfirm={() => remove.mutateAsync().then(() => undefined)}
      />
    </div>
  );
  return (
    <>
      {workspace}

      <Modal.Backdrop
        isOpen={confirmLeave}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.();
        }}
      >
        <Modal.Container size="sm">
          <Modal.Dialog className="gap-4 overflow-y-auto max-sm:p-4">
            <Modal.CloseTrigger aria-label="关闭" />
            <Modal.Header className="pr-7">
              <Modal.Heading>
                {savingData ? '正在保存测试数据' : '离开前确认未提交内容'}
              </Modal.Heading>
              <Typography type="body-sm" color="muted">
                {hasUnsavedEdits ? '题目修改尚未保存。' : ''}
                {conflict
                  ? '服务端已有更新，请保留草稿并核对版本。'
                  : saveError || languageSaveFailure
                    ? '保存失败，留在工作台可以重试。'
                    : null}
                {calibration.hasReferenceSource ? '参考程序只在当前页面内存中，离开后会丢失。' : ''}
                {hasPendingInputs ? '暂存的输入文件仅保留在当前工作台，离开后会丢失。' : ''}
                {hasProgramDraft ? '标准程序尚未保存。' : ''}
                {hasProposalDraft ? 'AI 提案的输入尚未提交。' : ''}
                {calibration.hasLimitsDraft ? '运行限制草稿尚未生效。' : ''}
                {savingData
                  ? '离开不会撤销已提交的修改，请返回后核对保存结果。'
                  : hasTestDataDraft
                    ? '测试数据的修改尚未保存。'
                    : ''}
                {hasBuildDraft ? '本次构建计划仅保留在当前工作台，离开后会丢失。' : ''}
                {hasInputDraft ? '生成答案的输入尚未应用。' : ''}
                {hasAnswerSettings
                  ? '离开会丢失生成答案时临时填写的标程或限制，已保存的内容不受影响。'
                  : ''}
                {hasMaterialDraft ? '出题材料的修改尚未保存。' : ''}
              </Typography>
            </Modal.Header>
            <Modal.Footer>
              <Button variant="outline" onPress={() => blocker.reset?.()} size="lg">
                留在工作台
              </Button>
              <Button variant="danger" onPress={() => blocker.proceed?.()} size="lg">
                {savingData ? '仍要离开' : '放弃并离开'}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}

function SaveStatus({
  subject,
  autosave,
  isDirty,
  isSaving,
  onErrorClick,
  titleInvalid,
  lastSavedAt,
}: {
  subject: string;
  autosave: boolean;
  isDirty: boolean;
  isSaving: boolean;
  onErrorClick: (() => void) | undefined;
  titleInvalid: boolean;
  lastSavedAt: Date | undefined;
}) {
  let content: ReactNode;
  if (isSaving) content = subject + '正在保存…';
  else if (onErrorClick)
    content = (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-danger-soft-foreground underline @max-xs:min-w-0 @max-xs:px-0 @max-xs:text-xs"
        onPress={onErrorClick}
      >
        保存失败
      </Button>
    );
  else if (isDirty && titleInvalid) content = '题面暂未保存';
  else if (isDirty) content = subject + (autosave ? '等待自动保存' : '未保存');
  else if (lastSavedAt) {
    content = `已保存 ${lastSavedAt.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  } else if (autosave) content = '自动保存';
  else content = '修改保存后立即生效';
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        'text-muted inline-flex min-w-0 items-center justify-end gap-1.5 text-xs tabular-nums',
        '@lg:mr-1 @lg:w-32',
        !onErrorClick && !autosave && '@max-lg:sr-only',
        !onErrorClick && autosave && '@max-lg:mr-1 @max-lg:w-5',
      )}
    >
      {!onErrorClick &&
        (isSaving ? (
          <Spinner size="sm" color="current" className="@lg:hidden" />
        ) : isDirty ? (
          <Save aria-hidden className="text-warning-soft-foreground size-4 @lg:hidden" />
        ) : (
          (autosave || lastSavedAt) && <CloudCheck aria-hidden className="size-4 shrink-0" />
        ))}
      {onErrorClick ? content : <span className="@max-lg:sr-only">{content}</span>}
    </p>
  );
}
