import { Button, Disclosure, Popover, Spinner, Tabs, Typography } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  type ReactNode,
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useState,
} from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { EditorSessions } from '@/components/editors/editor-sessions';
import { SearchInput } from '@/components/search-input';
import {
  adminLanguageKeys,
  listLanguageSettings,
} from '@/features/admin-languages/api/admin-languages-api';
import { driverSkeleton, editorSyntax } from '@/features/languages/language';
import type {
  AdminProblem,
  ProblemLanguageInput,
  ProblemLanguageLimits,
  PublishLanguageCheck,
} from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { languageLimitsQuery, problemKeys, replaceProblemLanguages } from '../api/problems-api';
import { problemLimitSource } from '../lib/problem-language-limits';
import {
  allAwaitCalibration,
  type DriverEdit,
  problemLanguageOptions,
} from '../lib/problem-language-options';
import { inlineLanguageLimit, ProblemLanguageChoices } from './problem-language-choices';
import { ProblemReferenceEditor, useReferenceDrafts } from './problem-reference-editor';
import { ConfirmationDialog } from './problem-workbench-dialogs';
import { AUTOSAVE_DELAY_MS } from './use-problem-workbench-save';

function LimitSummary({ limit }: { limit: ProblemLanguageLimits }) {
  return (
    <>
      <span className="text-muted">{problemLimitSource(limit)}</span>
      {limit.cpuNs !== null && limit.memoryBytes !== null && (
        <span className="font-mono tabular-nums">
          {limit.cpuNs / 1_000_000} ms · {limit.memoryBytes / 1_048_576} MiB
        </span>
      )}
      {(limit.cpuCapped || limit.memoryCapped) && (
        <span className="text-warning-soft-foreground">
          {limit.cpuCapped && '时间已截断 '}
          {limit.memoryCapped && '内存已截断'}
        </span>
      )}
    </>
  );
}

function LimitComparison({
  items,
  languages,
  current,
}: {
  items: readonly ProblemLanguageLimits[];
  languages: AdminProblem['allowedLanguages'];
  current: string;
}) {
  const [query, setQuery] = useState('');
  const searchable = items.length > 7;
  const names = new Map(languages.map(({ id, displayName }) => [id, displayName]));
  const filter = searchable ? query.trim().toLowerCase() : '';
  const matches = items.filter(
    ({ languageId }) =>
      languageId !== current &&
      (!filter ||
        languageId.includes(filter) ||
        names.get(languageId)?.toLowerCase().includes(filter)),
  );
  const active = items.find((item) => item.languageId === current);
  const rows = active ? [active, ...matches] : matches;
  return (
    <Popover.Dialog
      aria-label="各语言运行限制"
      className="flex max-h-[min(62dvh,26rem)] flex-col gap-2 p-3"
    >
      {searchable && (
        <SearchInput
          aria-label="搜索对比语言"
          placeholder="搜索其他语言名称或 ID"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      )}
      <ul
        className="divide-separator min-h-0 divide-y overflow-y-auto overscroll-contain text-sm"
        aria-label="运行限制"
      >
        {rows.map((item) => (
          <li
            key={item.languageId}
            aria-current={item === active ? 'true' : undefined}
            className="aria-current:bg-overlay flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 py-2 aria-current:sticky aria-current:top-0"
          >
            <span
              className={
                item === active
                  ? 'text-accent-soft-foreground mr-auto font-semibold wrap-anywhere'
                  : 'mr-auto font-medium wrap-anywhere'
              }
            >
              {names.get(item.languageId) ?? item.languageId}
            </span>
            <LimitSummary limit={item} />
          </li>
        ))}
      </ul>
      {filter && !matches.length && (
        <p role="status" className="text-muted py-2 text-sm">
          没有匹配的其他语言
        </p>
      )}
    </Popover.Dialog>
  );
}

function values(problem: AdminProblem): ProblemLanguageInput[] {
  return problem.allowedLanguages.map((language) => ({
    id: language.id,
    starterCode: language.starterCode,
    judgeTemplate: language.judgeTemplate ?? null,
  }));
}

export type ProblemLanguagesHandle = {
  save: (rowVersion: number) => Promise<AdminProblem>;
  add: (ids: string[]) => void;
  selectForRepair: (id: string) => void;
  stage: (languages: ProblemLanguageInput[]) => void;
};

export function ProblemLanguagesEditor({
  active,
  readiness,
  composing,
  sectionId,
  problem,
  blocked,
  saveFailed,
  onDirtyChange,
  saveRef,
  onRequestSave,
  onCalibrate,
  onPrepareTestData,
  onDriverStatus,
  validatedCalibrations,
  tools,
  onProgramDirty,
  materialsDirty,
  onUseReference,
  calibrating,
  buildAvailable,
  refresh,
}: {
  active: boolean;
  readiness: PublishLanguageCheck[] | undefined;
  composing: boolean;
  sectionId: string;
  problem: AdminProblem;
  blocked: boolean;
  saveFailed: boolean;
  onDirtyChange: (dirty: boolean) => void;
  saveRef: Ref<ProblemLanguagesHandle>;
  onRequestSave: () => void;
  onCalibrate: (languageId: string, benchmark?: boolean) => void;
  onPrepareTestData: () => void;
  onDriverStatus: (status: string | undefined) => void;
  validatedCalibrations: Record<string, string>;
  tools?: ReactNode;
  onProgramDirty: (dirty: boolean) => void;
  materialsDirty: boolean;
  onUseReference: (languageId: string, source: string, target: 'answers' | 'calibration') => void;
  calibrating?: boolean;
  buildAvailable?: boolean | undefined;
  refresh: () => Promise<void>;
}) {
  const client = useQueryClient();
  const [sessions] = useState(() => new EditorSessions());
  // 首次进入再创建代码编辑器。切换出题阶段只隐藏面板，保留选区与撤销历史。
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  const catalog = useQuery({
    queryKey: adminLanguageKeys.all,
    queryFn: ({ signal }) => listLanguageSettings(signal),
    // CORE 的驱动状态在其他阶段也依赖平台前缀，尤其是从平台设置页切回时。
    enabled: active || problem.codeMode === 'CORE',
    refetchOnWindowFocus: problem.codeMode === 'CORE' ? 'always' : true,
  });
  const limits = useQuery(languageLimitsQuery(problem, active));
  const [drafts, setDrafts] = useState(() => values(problem));
  const [saved, setSaved] = useState(() => values(problem));
  const [seen, setSeen] = useState(problem);
  const [selected, setSelected] = useState(problem.allowedLanguages[0]?.id ?? '');
  const primaryFile = problem.codeMode === 'CORE' ? 'driver' : 'starter';
  const [file, setFile] = useState<'driver' | 'starter' | 'reference'>(primaryFile);
  const [removing, setRemoving] = useState<string>();
  const [edited, setEdited] = useState<Record<string, DriverEdit>>({});
  const dirty =
    drafts.length !== saved.length ||
    drafts.some((language, index) => {
      const previous = saved[index];
      return (
        language.id !== previous?.id ||
        language.starterCode !== previous.starterCode ||
        language.judgeTemplate !== previous.judgeTemplate
      );
    });
  if (seen !== problem) {
    setSeen(problem);
    if (!dirty) {
      setDrafts(values(problem));
      setSaved(values(problem));
    }
  }
  const editable = problem.status === 'ACTIVE';
  const options = problemLanguageOptions({
    problem,
    catalog: catalog.data,
    drafts,
    saved,
    edited,
    validated: validatedCalibrations,
  });
  // 只在已保存语言和检查结果对应时复用状态。编辑某门语言不能让其他语言的缺项消失。
  const checked =
    readiness?.length === saved.length &&
    saved.every(({ id }) => readiness.some((item) => item.languageId === id))
      ? readiness
      : undefined;
  const added = options.filter((option) => option.change === '待新增').length;
  const removed = options.filter((option) => option.change === '待移除').length;
  const selectedOption =
    options.find((option) => option.id === selected && option.draft) ?? options[0];
  const current = selectedOption?.draft;
  const reference = useReferenceDrafts(
    problem,
    current?.id ?? '',
    active && file === 'reference' && !!selectedOption?.original,
    refresh,
    onProgramDirty,
  );
  const displayName = selectedOption?.displayName ?? '';
  const prefix = selectedOption?.prefix;
  const driverStatus = selectedOption?.issue;
  const incomplete = options.filter((option) => option.issue && option.issue !== '驱动待验证');
  const save = useMutation({
    gcTime: 0,
    networkMode: 'always',
    mutationFn: (submitted: { languages: ProblemLanguageInput[]; rowVersion: number }) =>
      replaceProblemLanguages(problem.id, {
        rowVersion: submitted.rowVersion,
        allowedLanguages: submitted.languages,
      }),
    onSuccess: async (result, submitted) => {
      setSaved(submitted.languages);
      const queryKey = problemKeys.adminProblem(problem.id);
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData(queryKey, result);
      void client.invalidateQueries({ queryKey: problemKeys.publishCheck(problem.id) });
      void client.invalidateQueries({ queryKey: problemKeys.limits(problem.id) });
      void client.invalidateQueries({ queryKey: [...problemKeys.admin, 'list'] });
      if (problem.visibility === 'PUBLIC') {
        void client.invalidateQueries({ queryKey: problemKeys.readyLanguages(problem.slug) });
        void client.invalidateQueries({ queryKey: problemKeys.detail(problem.slug) });
        void client.invalidateQueries({ queryKey: [...problemKeys.all, 'public-list'] });
      }
    },
  });
  useImperativeHandle(saveRef, () => ({
    add: addLanguages,
    save: (rowVersion) => save.mutateAsync({ languages: drafts, rowVersion }),
    selectForRepair: (id) => {
      setSelected(id);
      setFile(primaryFile);
    },
    stage: (languages) => {
      save.reset();
      setDrafts(languages);
    },
  }));
  useLayoutEffect(() => onDirtyChange(dirty), [dirty, drafts, onDirtyChange]);
  const requestAutosave = useEffectEvent(onRequestSave);
  useEffect(() => {
    if (
      !dirty ||
      composing ||
      blocked ||
      !editable ||
      problem.visibility === 'PUBLIC' ||
      save.isPending ||
      saveFailed
    )
      return;
    const timer = window.setTimeout(() => requestAutosave(), active ? AUTOSAVE_DELAY_MS : 0);
    return () => window.clearTimeout(timer);
  }, [
    active,
    dirty,
    drafts,
    composing,
    blocked,
    editable,
    problem.visibility,
    save.isPending,
    saveFailed,
  ]);

  function change(field: 'starterCode' | 'judgeTemplate', value: string) {
    if (!current) return;
    // 输入会继续，不能 reset 正在写入的 Mutation，否则会提前解除保存保护。
    if (save.isError) save.reset();
    if (field === 'judgeTemplate') {
      // 回到修改前的驱动（含撤销）时，不再提示这次编辑需要重新验证。
      const calibrationId = validatedCalibrations[current.id];
      setEdited((previous) => {
        const baseline = previous[current.id];
        if (baseline && baseline.calibrationId === calibrationId) return previous;
        return { ...previous, [current.id]: { calibrationId, before: current.judgeTemplate } };
      });
    }
    setDrafts((previous) =>
      previous.map((language) =>
        language.id === current.id
          ? { ...language, [field]: field === 'judgeTemplate' ? value || null : value }
          : language,
      ),
    );
  }

  function addLanguages(ids: string[]) {
    if (!ids.length || drafts.length + ids.length > 32 || save.isPending) return;
    save.reset();
    const next = [...drafts];
    for (const id of ids) {
      const original = saved.find((item) => item.id === id);
      if (original) {
        // 撤销移除时复用原配置和展示顺序，避免把已保存的模板清空。
        const preceding = saved.slice(0, saved.indexOf(original));
        const index = preceding.filter((item) => next.some((draft) => draft.id === item.id)).length;
        next.splice(index, 0, original);
      } else {
        next.push({ id, starterCode: '', judgeTemplate: null });
      }
    }
    setDrafts(next);
    if (ids[0]) setSelected(ids[0]);
    setFile(primaryFile);
  }

  const isSkeleton = driverStatus === '仅有骨架';
  const limit = limits.data?.find((item) => item.languageId === current?.id);
  const calibrated = Boolean(!limits.isError && limit?.limitSource);
  const sharedCalibration =
    !!problem.testData &&
    limits.isSuccess &&
    !checked?.some((item) => item.ready) &&
    allAwaitCalibration(saved, limits.data);
  const languageCheck = checked?.find((item) => item.languageId === current?.id);
  const blockedForLanguage = languageCheck?.checks.some(
    (item) => item.code !== 'CALIBRATION' && !item.passed,
  );
  const driverReady = Boolean(current?.judgeTemplate?.trim()) && prefix != null && !isSkeleton;
  const needsCalibration =
    driverReady && problem.testData && (driverStatus === '驱动待验证' || !calibrated);
  const prepareData = driverReady && !problem.testData;
  const canCalibrate = editable && !dirty;
  const verifyDriver =
    canCalibrate &&
    !blockedForLanguage &&
    driverReady &&
    driverStatus === '驱动待验证' &&
    limits.isSuccess &&
    !!problem.testData;
  const driverNotice = isSkeleton
    ? '仅填入驱动骨架，请补全读入、调用和输出逻辑。'
    : needsCalibration && dirty
      ? '保存语言配置后再标定。'
      : driverStatus === '驱动待验证' && calibrated
        ? '驱动已修改，现有限制仍生效，建议重新标定。'
        : undefined;
  const issue = incomplete[0] ?? options.find((option) => option.issue);
  const driverLabel =
    incomplete.length > 1
      ? `${incomplete.length} 门待补齐`
      : issue && `${issue.displayName} ${issue.issue}`;
  useEffect(() => onDriverStatus(driverLabel), [driverLabel, onDriverStatus]);
  // 保存结果统一由顶栏播报。公开题的窄屏顶栏只容得下保存图标，在这里补上可见状态。
  const saveStatus =
    editable && problem.visibility === 'PRIVATE' && dirty && !saveFailed ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        isDisabled={blocked || composing}
        isPending={save.isPending}
        onPress={onRequestSave}
      >
        {save.isPending && <Spinner size="sm" color="current" />}
        保存语言
      </Button>
    ) : problem.visibility === 'PUBLIC' && (save.isPending || dirty || save.isSuccess) ? (
      <span aria-hidden="true" className="text-muted shrink-0 text-sm sm:hidden">
        {save.isPending ? '正在保存…' : dirty ? '未保存' : '已保存'}
      </span>
    ) : null;

  return (
    <section
      id={sectionId}
      tabIndex={-1}
      className="@container grid min-w-0 grid-cols-1 gap-3 outline-none md:gap-4"
      aria-label="题目语言配置"
    >
      <div className="grid min-w-0 grid-cols-1 gap-2">
        <ProblemLanguageChoices
          sectionId={sectionId}
          options={options}
          currentId={current?.id}
          checked={problem.testData ? checked : undefined}
          sharedCalibration={sharedCalibration}
          editable={editable}
          saving={save.isPending || reference.saving}
          catalogError={catalog.isError}
          onSelect={setSelected}
          onAdd={addLanguages}
          onRemove={setRemoving}
          pendingReferences={reference.drafts}
          tools={
            <>
              {saveStatus}
              {tools}
            </>
          }
        />
        {added > 0 || removed > 0 ? (
          <span className="text-muted text-sm" role="status">
            已保存 {saved.length} 门{added > 0 && ` · 待新增 ${added} 门`}
            {removed > 0 && ` · 待移除 ${removed} 门`}
          </span>
        ) : drafts.length > inlineLanguageLimit ? (
          <span className="text-muted text-sm">
            已配置 {drafts.length} 门
            {!dirty && checked && ` · 可作答 ${checked.filter((item) => item.ready).length} 门`}
          </span>
        ) : null}
        {catalog.isPending ? (
          <p className="text-muted text-sm" role="status">
            正在读取可添加语言…
          </p>
        ) : null}
      </div>
      {blocked && dirty && !saveFailed && problem.visibility === 'PUBLIC' ? (
        <p className="text-default-foreground text-sm" role="status">
          请用顶栏「保存题面和语言并生效」。
        </p>
      ) : null}
      {catalog.isError ? (
        <p className="text-danger-soft-foreground text-sm" role="alert">
          语言目录加载失败。
          <Button type="button" variant="ghost" onPress={() => void catalog.refetch()}>
            重试
          </Button>
        </p>
      ) : null}
      {visited && current ? (
        <Tabs
          className="min-w-0 gap-3"
          selectedKey={file}
          keyboardActivation="manual"
          onSelectionChange={(key) => {
            if (key === 'driver' || key === 'starter' || key === 'reference') setFile(key);
          }}
        >
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Tabs.ListContainer className="max-w-full min-w-0">
              <Tabs.List aria-label="程序文件">
                {problem.codeMode === 'CORE' && (
                  <Tabs.Tab id="driver" className="w-auto">
                    判题驱动
                    <Tabs.Indicator />
                  </Tabs.Tab>
                )}
                <Tabs.Tab id="starter" className="w-auto">
                  起始代码
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="reference" className="w-auto">
                  标准程序
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
            {problem.testData && current && (
              <div
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm"
                role="group"
                aria-label={`${displayName} 运行限制`}
              >
                {!selectedOption?.original ? (
                  <span className="text-muted">保存后检查运行限制</span>
                ) : limits.isPending ? (
                  <span className="text-muted">正在读取限制…</span>
                ) : limits.isError ? (
                  <span className="text-danger-soft-foreground" role="alert">
                    {apiErrorMessage(limits.error, '限制读取失败。')}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onPress={() => void limits.refetch()}
                    >
                      重试限制
                    </Button>
                  </span>
                ) : limit ? (
                  <>
                    <LimitSummary limit={limit} />
                    <div className="flex min-w-0 flex-wrap items-center gap-1">
                      {canCalibrate && !verifyDriver && (
                        <Button
                          type="button"
                          variant={calibrated ? 'ghost' : 'primary'}
                          size="sm"
                          className="max-w-full min-w-0"
                          onPress={() => onCalibrate(current.id)}
                        >
                          {calibrated ? (
                            '调整限制'
                          ) : (
                            <>
                              设置限制 <span className="truncate">{displayName}</span>
                            </>
                          )}
                        </Button>
                      )}
                      {limits.data.length > 1 && !sharedCalibration && (
                        <Popover>
                          <Button type="button" variant="ghost" size="sm">
                            对比限制
                          </Button>
                          <Popover.Content placement="bottom end" className="w-[min(26rem,92vw)]">
                            <LimitComparison
                              items={limits.data}
                              languages={problem.allowedLanguages}
                              current={current.id}
                            />
                          </Popover.Content>
                        </Popover>
                      )}
                    </div>
                  </>
                ) : (
                  <span className="text-muted">尚无有效限制</span>
                )}
              </div>
            )}
          </div>
          {problem.codeMode === 'CORE' ? (
            <Tabs.Panel id="driver" className="m-0 min-w-0 p-0">
              <section
                data-driver-editor
                aria-label="驱动代码"
                className="grid min-w-0 grid-cols-1 gap-2"
              >
                <CodeBlockEditor
                  caption={
                    <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 whitespace-normal">
                      <span className="text-foreground truncate" title={displayName}>
                        {displayName}
                      </span>
                      <span className="text-muted font-normal">驱动必填</span>
                      {editable && !current.judgeTemplate?.trim() && driverSkeleton(current.id) ? (
                        <Button
                          type="button"
                          className="ml-auto"
                          variant="outline"
                          size="sm"
                          onPress={() => change('judgeTemplate', driverSkeleton(current.id) ?? '')}
                        >
                          填入骨架
                        </Button>
                      ) : null}
                    </div>
                  }
                  session={{ sessions, id: `driver:${current.id}` }}
                  mode="code"
                  size="compact"
                  className="@xl:[&_.cm-editor]:min-h-[clamp(14rem,46svh,36rem)]"
                  language={editorSyntax(current.id)}
                  value={current.judgeTemplate ?? ''}
                  readOnly={!editable}
                  aria-label={`${displayName} 驱动代码`}
                  onChange={(value) => change('judgeTemplate', value)}
                />
                {editable && (driverNotice || prepareData || verifyDriver) ? (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {driverNotice && (
                      <span role="status" className="text-warning-soft-foreground mr-auto text-sm">
                        {driverNotice}
                      </span>
                    )}
                    {prepareData ? (
                      <Button onPress={onPrepareTestData}>准备测试数据</Button>
                    ) : verifyDriver ? (
                      <Button
                        variant={calibrated ? 'outline' : 'primary'}
                        className="max-w-full min-w-0"
                        onPress={() => onCalibrate(current.id, true)}
                      >
                        {calibrated ? '重新标定' : '开始标定'}{' '}
                        <span className="truncate">{displayName}</span>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </section>
            </Tabs.Panel>
          ) : null}
          <Tabs.Panel id="starter" className="m-0 min-w-0 p-0">
            <section
              aria-label="起始代码"
              className="grid min-w-0 grid-cols-1 gap-2 only:col-span-full"
            >
              <CodeBlockEditor
                caption={
                  <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 whitespace-normal">
                    <span className="text-foreground truncate" title={displayName}>
                      {displayName}
                    </span>
                    <span className="text-muted font-normal">作答模板 · 可选</span>
                  </div>
                }
                session={{ sessions, id: `starter:${current.id}` }}
                mode="code"
                size="compact"
                className="@xl:[&_.cm-editor]:min-h-[clamp(14rem,46svh,36rem)]"
                language={editorSyntax(current.id)}
                value={current.starterCode}
                readOnly={!editable}
                aria-label={`${displayName} 起始代码`}
                onChange={(value) => change('starterCode', value)}
              />
            </section>
          </Tabs.Panel>
          <Tabs.Panel id="reference" className="m-0 min-w-0 p-0">
            {selectedOption?.original ? (
              <ProblemReferenceEditor
                key={current.id}
                id={current.id}
                displayName={displayName}
                codeMode={problem.codeMode}
                editable={editable}
                blocked={blocked || dirty}
                materialsDirty={materialsDirty}
                reference={reference}
                sessions={sessions}
                canGenerate={
                  problem.visibility === 'PRIVATE' && (problem.codeMode === 'ACM' || driverReady)
                }
                canCalibrate={!!problem.testData && !!languageCheck && canCalibrate}
                calibrating={!!calibrating}
                buildAvailable={buildAvailable !== false}
                onUse={(target) => onUseReference(current.id, reference.text, target)}
              />
            ) : (
              <Typography type="body-sm" color="muted">
                保存新增语言后即可编辑标程。
              </Typography>
            )}
          </Tabs.Panel>
          {problem.codeMode === 'CORE' ? (
            <section aria-label="前缀代码" className="col-span-full min-w-0 wrap-anywhere">
              {prefix != null ? (
                <Disclosure className="min-w-0 text-sm">
                  <Disclosure.Heading level={3}>
                    <Button
                      slot="trigger"
                      variant="ghost"
                      size="sm"
                      className="text-start whitespace-normal"
                    >
                      <span>前缀代码</span>
                      <span className="text-muted font-normal">平台共用，只读</span>
                      <Disclosure.Indicator />
                    </Button>
                  </Disclosure.Heading>
                  <Disclosure.Content>
                    <Disclosure.Body>
                      {prefix.trim() ? (
                        <pre className="bg-surface-secondary text-surface-secondary-foreground overflow-x-auto rounded-lg p-3 font-mono">
                          {prefix}
                        </pre>
                      ) : (
                        <Typography type="body-sm" color="muted">
                          平台已配置空白前缀。
                        </Typography>
                      )}
                      <Link
                        className="text-accent-soft-foreground mt-2 inline-flex underline underline-offset-4"
                        to="/admin/languages/$languageId"
                        params={{ languageId: current.id }}
                        target="_blank"
                        rel="noopener"
                      >
                        {displayName} 平台设置（新标签页）
                      </Link>
                    </Disclosure.Body>
                  </Disclosure.Content>
                </Disclosure>
              ) : catalog.isPending ? (
                <Typography type="body-sm" color="muted">
                  正在读取平台前缀…
                </Typography>
              ) : catalog.isError ? (
                <Typography type="body-sm" color="muted">
                  重试语言目录后可查看平台前缀。
                </Typography>
              ) : (
                <Typography type="body-sm" color="muted">
                  {displayName} 缺少平台前缀，暂不可作答。{' '}
                  <Link
                    className="text-accent-soft-foreground underline underline-offset-4"
                    to="/admin/languages"
                    target="_blank"
                    rel="noopener"
                  >
                    查看平台语言目录（新标签页）
                  </Link>
                </Typography>
              )}
            </section>
          ) : null}
        </Tabs>
      ) : null}
      <ConfirmationDialog
        open={removing !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemoving(undefined);
        }}
        title="移除这门语言？"
        description={
          reference.draft
            ? `请先保存或放弃 ${displayName} 的标程草稿。`
            : `保存后关闭 ${displayName} 的新作答入口，保留运行限制与历史提交。该语言未保存的代码会被移除。`
        }
        confirmDisabled={!!reference.draft || reference.saving || save.isPending}
        confirmLabel="移除语言"
        onConfirm={() => {
          save.reset();
          setDrafts(drafts.filter((item) => item.id !== removing));
          setRemoving(undefined);
          return Promise.resolve();
        }}
      />
    </section>
  );
}
