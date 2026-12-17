import {
  Button,
  cn,
  Disclosure,
  Dropdown,
  Label,
  Popover,
  Spinner,
  Typography,
  typographyVariants,
} from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, MoreHorizontal, Plus, Undo2 } from 'lucide-react';
import {
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useState,
} from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { EditorSessions } from '@/components/editors/editor-sessions';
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
import { codeModeLabels } from '../lib/code-mode';
import { problemLimitSource } from '../lib/problem-language-limits';
import {
  type DriverEdit,
  languageReadiness,
  problemLanguageOptions,
} from '../lib/problem-language-options';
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

function values(problem: AdminProblem): ProblemLanguageInput[] {
  return problem.allowedLanguages.map((language) => ({
    id: language.id,
    starterCode: language.starterCode,
    judgeTemplate: language.judgeTemplate ?? null,
  }));
}

export type ProblemLanguagesHandle = {
  save: (rowVersion: number) => Promise<AdminProblem>;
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
  onDirtyChange,
  saveRef,
  onRequestSave,
  onCalibrate,
  onPrepareTestData,
  onDriverStatus,
  validatedCalibrations,
}: {
  active: boolean;
  readiness: PublishLanguageCheck[] | undefined;
  composing: boolean;
  sectionId: string;
  problem: AdminProblem;
  blocked: boolean;
  onDirtyChange: (dirty: boolean) => void;
  saveRef: Ref<ProblemLanguagesHandle>;
  onRequestSave: () => void;
  onCalibrate: (languageId: string) => void;
  onPrepareTestData: () => void;
  onDriverStatus: (status: string | undefined) => void;
  validatedCalibrations: Record<string, string>;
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
  const limits = useQuery(languageLimitsQuery(problem.id, active && problem.testData !== null));
  const [drafts, setDrafts] = useState(() => values(problem));
  const [saved, setSaved] = useState(() => values(problem));
  const [seen, setSeen] = useState(problem);
  const [selected, setSelected] = useState(problem.allowedLanguages[0]?.id ?? '');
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
  const checked =
    !dirty &&
    readiness?.length === saved.length &&
    saved.every(({ id }) => readiness.some((item) => item.languageId === id))
      ? readiness
      : undefined;
  const added = options.filter((option) => option.change === '待新增').length;
  const removed = options.filter((option) => option.change === '待移除').length;
  const selectedOption =
    options.find((option) => option.id === selected && option.draft) ?? options[0];
  const current = selectedOption?.draft;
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
    save: (rowVersion) => save.mutateAsync({ languages: drafts, rowVersion }),
    selectForRepair: setSelected,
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
      save.isError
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
    save.isError,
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

  function addLanguage(id: string, original: ProblemLanguageInput | undefined) {
    save.reset();
    const next = [...drafts];
    if (original) {
      // 撤销移除时复用原配置和展示顺序，避免把已保存的模板清空。
      const preceding = saved.slice(0, saved.indexOf(original));
      const index = preceding.filter((item) => next.some((draft) => draft.id === item.id)).length;
      next.splice(index, 0, original);
    } else {
      next.push({ id, starterCode: '', judgeTemplate: null });
    }
    setDrafts(next);
    setSelected(id);
  }

  const isSkeleton = driverStatus === '仅有骨架';
  const limit = limits.data?.find((item) => item.languageId === current?.id);
  const calibrated = Boolean(!limits.isError && limit?.limitSource);
  const driverReady = Boolean(current?.judgeTemplate?.trim()) && prefix != null && !isSkeleton;
  const needsCalibration =
    driverReady && problem.testData && (driverStatus === '驱动待验证' || !calibrated);
  const prepareData = driverReady && !problem.testData;
  const showCalibration =
    needsCalibration && selectedOption?.original && !dirty && limits.isSuccess;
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
    editable && problem.visibility === 'PRIVATE' && dirty && !save.isError ? (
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
      className="@container grid min-w-0 grid-cols-1 gap-5 outline-none"
      aria-label="题目语言配置"
    >
      <div className="grid min-w-0 grid-cols-1 gap-2">
        <div className="flex min-h-8 items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className={typographyVariants({ type: 'h6' }).base()}>语言配置</h2>
            <span className="text-muted flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span>{codeModeLabels[problem.codeMode]}</span>
              {added > 0 || removed > 0 ? (
                <span role="status">
                  已保存 {saved.length} 门{added > 0 && ` · 待新增 ${added} 门`}
                  {removed > 0 && ` · 待移除 ${removed} 门`}
                </span>
              ) : (
                <span>
                  已配置 {drafts.length} 门
                  {checked && ` · 可作答 ${checked.filter((item) => item.ready).length} 门`}
                </span>
              )}
              {incomplete.length > 0 && <span>{incomplete.length} 门待补齐</span>}
            </span>
          </div>
          {saveStatus}
        </div>
        <ul aria-label="本题与可添加语言" className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
          {options.map(({ id, displayName: name, draft, original, change, issue }) => {
            const selected = current?.id === id;
            const showMenu = selected && editable && drafts.length > 1;
            const action = draft
              ? editable
                ? '编辑'
                : '查看'
              : original
                ? '撤销移除'
                : editable
                  ? '添加'
                  : '未添加';
            const result = checked?.find((item) => item.languageId === id);
            const label =
              [issue, change].filter(Boolean).join(' · ') ||
              languageReadiness(result, !!problem.testData);
            const statusId = `${sectionId}-status-${id}`;
            return (
              <li
                key={id}
                className={cn(
                  'relative flex min-w-0 items-center rounded-xl border transition-colors motion-reduce:transition-none',
                  draft ? 'bg-surface text-surface-foreground' : 'border-dashed',
                  selected &&
                    'border-accent/60 bg-accent-soft/50 text-foreground forced-colors:outline',
                )}
              >
                <Button
                  aria-label={`${action} ${name}`}
                  aria-describedby={statusId}
                  {...(draft ? { 'aria-pressed': selected } : {})}
                  variant="ghost"
                  className="aria-pressed:hover:text-foreground h-auto min-w-0 flex-1 flex-col items-start justify-center gap-1 self-stretch px-3 py-2 text-left whitespace-normal aria-pressed:hover:bg-transparent @4xl:flex-row @4xl:flex-wrap @4xl:items-center @4xl:justify-between @4xl:gap-x-2"
                  isDisabled={
                    !draft &&
                    (!editable ||
                      save.isPending ||
                      drafts.length >= 32 ||
                      (!original && catalog.isError))
                  }
                  onPress={() => (draft ? setSelected(id) : addLanguage(id, original))}
                >
                  <span
                    className={cn(
                      'min-w-0 wrap-anywhere',
                      selected && 'font-semibold',
                      showMenu && '@max-4xl:pr-6',
                    )}
                  >
                    {name}
                  </span>
                  <span
                    id={statusId}
                    className={cn(
                      'text-muted inline-flex min-w-0 items-center gap-1 text-sm font-normal wrap-anywhere break-keep',
                      selected && 'text-foreground',
                      (issue || label === '节点离线') && 'text-warning-soft-foreground',
                      label === '可作答' && 'text-success-soft-foreground',
                    )}
                  >
                    {draft ? (
                      <>
                        {label === '可作答' && <Check aria-hidden className="size-4" />}
                        {label}
                      </>
                    ) : original ? (
                      <>
                        <Undo2 aria-hidden className="size-3.5" />
                        待移除 · 撤销
                      </>
                    ) : editable ? (
                      <>
                        <Plus aria-hidden className="size-3.5" />
                        添加
                      </>
                    ) : (
                      '未添加'
                    )}
                  </span>
                </Button>
                {showMenu ? (
                  <Dropdown>
                    <Button
                      isDisabled={save.isPending}
                      aria-label="当前语言操作"
                      render={(props) => <button {...props} title={`${name} 操作`} />}
                      className="mr-1 @max-4xl:absolute @max-4xl:top-1 @max-4xl:right-0"
                      variant="ghost"
                      isIconOnly
                      size="sm"
                    >
                      <MoreHorizontal aria-hidden />
                    </Button>
                    <Dropdown.Popover placement="bottom end" className="min-w-44">
                      <Dropdown.Menu>
                        <Dropdown.Item
                          id="remove"
                          textValue={'移除 ' + name}
                          variant="danger"
                          onAction={() => setRemoving(id)}
                        >
                          <Label>移除 {name}</Label>
                        </Dropdown.Item>
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>
                ) : null}
              </li>
            );
          })}
        </ul>
        {catalog.isPending ? (
          <p className="text-muted text-sm" role="status">
            正在读取可添加语言…
          </p>
        ) : drafts.length >= 32 && options.length > drafts.length ? (
          <Typography type="body-sm" color="muted">
            每题最多添加 32 门语言。
          </Typography>
        ) : null}
      </div>
      {blocked && dirty && problem.visibility === 'PUBLIC' ? (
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
      {problem.testData && current && (
        <div
          className="bg-surface-secondary text-surface-secondary-foreground -mt-1 flex min-h-12 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-sm"
          role="group"
          aria-label={`${displayName} 运行限制`}
        >
          <span className="font-semibold">{displayName}</span>
          {!selectedOption?.original ? (
            <span className="text-muted">保存后检查运行限制</span>
          ) : limits.isPending ? (
            <span className="text-muted">正在读取限制…</span>
          ) : limits.isError ? (
            <span className="text-danger-soft-foreground" role="alert">
              {apiErrorMessage(limits.error, '限制读取失败。')}
              <Button type="button" size="sm" variant="ghost" onPress={() => void limits.refetch()}>
                重试限制
              </Button>
            </span>
          ) : limit ? (
            <>
              <LimitSummary limit={limit} />
              <div className="ml-auto flex flex-wrap items-center gap-1">
                {limits.data.length > 1 && (
                  <Popover>
                    <Button type="button" variant="ghost" size="sm">
                      对比限制
                    </Button>
                    <Popover.Content placement="bottom end" className="max-w-[min(26rem,92vw)]">
                      <Popover.Dialog aria-label="各语言运行限制" className="p-3">
                        <ul className="divide-separator max-h-[55dvh] divide-y overflow-auto text-sm">
                          {limits.data.map((item) => (
                            <li
                              key={item.languageId}
                              className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2"
                            >
                              <span className="font-medium wrap-anywhere">
                                {problem.allowedLanguages.find(
                                  (lang) => lang.id === item.languageId,
                                )?.displayName ?? item.languageId}
                              </span>
                              <LimitSummary limit={item} />
                            </li>
                          ))}
                        </ul>
                      </Popover.Dialog>
                    </Popover.Content>
                  </Popover>
                )}
                {editable &&
                  !dirty &&
                  !showCalibration &&
                  (problem.codeMode === 'ACM' || driverReady) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onPress={() => onCalibrate(current.id)}
                    >
                      {calibrated ? '调整标定' : '开始标定'}
                    </Button>
                  )}
              </div>
            </>
          ) : (
            <span className="text-muted">尚无有效限制</span>
          )}
        </div>
      )}
      {visited && current ? (
        <div className="grid min-w-0 grid-cols-1 items-start gap-5 @3xl:grid-cols-2">
          {problem.codeMode === 'CORE' ? (
            <section
              data-driver-editor
              aria-label="驱动代码"
              className="grid min-w-0 grid-cols-1 gap-2"
            >
              <CodeBlockEditor
                caption={
                  <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 whitespace-normal">
                    <h3
                      className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}
                    >
                      判题驱动
                    </h3>
                    <span className="text-muted text-sm font-normal">必填</span>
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
                className="@3xl:[&_.cm-editor]:min-h-[clamp(12rem,32svh,20rem)]"
                language={editorSyntax(current.id)}
                value={current.judgeTemplate ?? ''}
                readOnly={!editable}
                aria-label={`${displayName} 驱动代码`}
                onChange={(value) => change('judgeTemplate', value)}
              />
              {editable && (driverNotice || prepareData || showCalibration) ? (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {driverNotice && (
                    <span role="status" className="text-warning-soft-foreground mr-auto text-sm">
                      {driverNotice}
                    </span>
                  )}
                  {prepareData ? (
                    <Button variant="outline" onPress={onPrepareTestData}>
                      准备测试数据
                    </Button>
                  ) : showCalibration ? (
                    <Button variant="outline" onPress={() => onCalibrate(current.id)}>
                      {calibrated ? '重新标定' : '开始标定'} {displayName}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}
          <section
            aria-label="起始代码"
            className="grid min-w-0 grid-cols-1 gap-2 only:col-span-full"
          >
            <CodeBlockEditor
              caption={
                <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 whitespace-normal">
                  <h3
                    className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base()}
                  >
                    起始代码
                  </h3>
                  <span className="text-muted text-sm font-normal">可选</span>
                </div>
              }
              session={{ sessions, id: `starter:${current.id}` }}
              mode="code"
              size="compact"
              className="@3xl:[&_.cm-editor]:min-h-[clamp(12rem,32svh,20rem)]"
              language={editorSyntax(current.id)}
              value={current.starterCode}
              readOnly={!editable}
              aria-label={`${displayName} 起始代码`}
              onChange={(value) => change('starterCode', value)}
            />
          </section>
          {problem.codeMode === 'CORE' ? (
            <section aria-label="前缀代码" className="col-span-full min-w-0">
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
        </div>
      ) : null}
      <ConfirmationDialog
        open={removing !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemoving(undefined);
        }}
        title="移除这门语言？"
        description={`保存后关闭 ${displayName} 的新作答入口，保留标定事实与历史提交。该语言未保存的代码会被移除。`}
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
