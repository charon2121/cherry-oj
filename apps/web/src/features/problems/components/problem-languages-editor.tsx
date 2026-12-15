import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { MoreHorizontal } from 'lucide-react';
import { type Ref, useEffect, useImperativeHandle, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { SelectField } from '@/components/select-field';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  adminLanguageKeys,
  listLanguageSettings,
} from '@/features/admin-languages/api/admin-languages-api';
import { driverSkeleton, editorSyntax } from '@/features/languages/language';
import type { AdminProblem, ProblemLanguageInput } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { languageLimitsQuery, problemKeys, replaceProblemLanguages } from '../api/problems-api';
import { useWorkbenchMedia } from '../hooks/use-workbench-media';
import { problemLimitSource } from '../lib/problem-language-limits';
import { ConfirmationDialog } from './problem-workbench-dialogs';

function values(problem: AdminProblem): ProblemLanguageInput[] {
  return problem.allowedLanguages.map((language) => ({
    id: language.id,
    starterCode: language.starterCode,
    judgeTemplate: language.judgeTemplate ?? null,
  }));
}

export type ProblemLanguagesHandle = {
  save: (rowVersion: number) => Promise<AdminProblem>;
  stage: (languages: ProblemLanguageInput[]) => void;
};

export function ProblemLanguagesEditor({
  active,
  composing,
  sectionId,
  problem,
  blocked,
  onDirtyChange,
  saveRef,
  onSavingChange,
  onSaveSettled,
  onCalibrate,
  onPrepareTestData,
  onDriverStatus,
  validatedCalibrations,
}: {
  active: boolean;
  composing: boolean;
  sectionId: string;
  problem: AdminProblem;
  blocked: boolean;
  onDirtyChange: (dirty: boolean) => void;
  saveRef: Ref<ProblemLanguagesHandle>;
  onSavingChange: (saving: boolean) => void;
  onSaveSettled: (error: Error | null) => void;
  onCalibrate: (languageId: string) => void;
  onPrepareTestData: () => void;
  onDriverStatus: (status: string | undefined) => void;
  validatedCalibrations: Record<string, string>;
}) {
  const client = useQueryClient();
  const desktop = useWorkbenchMedia('(min-width: 1024px)');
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
  const [edited, setEdited] = useState<Record<string, string>>({});
  const dirty = JSON.stringify(drafts) !== JSON.stringify(saved);
  const added = drafts.filter((item) => !saved.some((original) => original.id === item.id)).length;
  const removed = saved.length + added - drafts.length;
  if (seen !== problem) {
    setSeen(problem);
    if (!dirty) {
      setDrafts(values(problem));
      setSaved(values(problem));
    }
  }
  const editable = problem.status === 'ACTIVE';
  const current = drafts.find((language) => language.id === selected) ?? drafts[0];
  const settings = catalog.data?.find((language) => language.id === current?.id);
  const known = problem.allowedLanguages.find((language) => language.id === current?.id);
  const displayName = settings?.displayName ?? known?.displayName ?? current?.id ?? '';
  const prefix = settings?.solutionPrefix ?? known?.solutionPrefix;
  const available = (catalog.data ?? []).filter(
    (item) => !drafts.some((language) => language.id === item.id),
  );
  const save = useMutation({
    mutationFn: (submitted: { languages: ProblemLanguageInput[]; rowVersion: number }) =>
      replaceProblemLanguages(problem.id, {
        rowVersion: submitted.rowVersion,
        allowedLanguages: submitted.languages,
      }),
    onSuccess: async (result, submitted) => {
      setSaved(submitted.languages);
      client.setQueryData(problemKeys.adminProblem(problem.id), result);
      await Promise.all([
        client.invalidateQueries({ queryKey: problemKeys.publishCheck(problem.id) }),
        client.invalidateQueries({ queryKey: problemKeys.limits(problem.id) }),
        client.invalidateQueries({ queryKey: problemKeys.readyLanguages(problem.slug) }),
        client.invalidateQueries({ queryKey: problemKeys.detail(problem.slug) }),
        client.invalidateQueries({ queryKey: [...problemKeys.admin, 'list'] }),
      ]);
    },
    onSettled: (_, error) => onSaveSettled(error),
  });
  useImperativeHandle(saveRef, () => ({
    save: (rowVersion) => save.mutateAsync({ languages: drafts, rowVersion }),
    stage: (languages) => {
      save.reset();
      setDrafts(languages);
    },
  }));
  useEffect(() => onSavingChange(save.isPending), [save.isPending, onSavingChange]);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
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
    const timer = window.setTimeout(
      () => save.mutate({ languages: drafts, rowVersion: problem.rowVersion }),
      800,
    );
    return () => window.clearTimeout(timer);
  }, [dirty, drafts, composing, blocked, editable, problem.visibility, problem.rowVersion, save]);

  function change(field: 'starterCode' | 'judgeTemplate', value: string) {
    if (!current) return;
    save.reset();
    if (field === 'judgeTemplate')
      setEdited((previous) => ({
        ...previous,
        [current.id]: validatedCalibrations[current.id] ?? '',
      }));
    setDrafts((previous) =>
      previous.map((language) =>
        language.id === current.id
          ? { ...language, [field]: field === 'judgeTemplate' ? value || null : value }
          : language,
      ),
    );
  }

  const isSkeleton = Boolean(
    current?.judgeTemplate && current.judgeTemplate.trim() === driverSkeleton(current.id)?.trim(),
  );
  const changedDriver =
    current &&
    Object.hasOwn(edited, current.id) &&
    (validatedCalibrations[current.id] ?? '') === edited[current.id];
  const limit = limits.data?.find((item) => item.languageId === current?.id);
  const calibrated = Boolean(!limits.isError && limit?.limitSource);
  const driverStatus =
    problem.codeMode !== 'CORE'
      ? undefined
      : !current?.judgeTemplate?.trim()
        ? '缺驱动'
        : isSkeleton
          ? '仅有骨架'
          : prefix == null
            ? '缺平台前缀'
            : changedDriver
              ? '驱动待验证'
              : undefined;
  const driverLabel = driverStatus && desktop ? `${displayName} ${driverStatus}` : driverStatus;
  useEffect(() => onDriverStatus(driverLabel), [driverLabel, onDriverStatus]);
  const saveStatus =
    editable && problem.visibility === 'PRIVATE' && dirty && !save.isError ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={blocked || composing}
        loading={save.isPending}
        onClick={() => save.mutate({ languages: drafts, rowVersion: problem.rowVersion })}
      >
        保存语言
      </Button>
    ) : (
      <span className="text-muted-foreground inline-flex items-center gap-1 text-xs" role="status">
        {save.isPending ? (
          '正在保存语言…'
        ) : (
          <>
            <span className="sr-only">语言配置</span>
            {dirty ? '未保存' : '已保存'}
          </>
        )}
      </span>
    );

  return (
    <section
      id={sectionId}
      tabIndex={-1}
      className="@container grid min-w-0 grid-cols-1 gap-5 outline-none"
      aria-label="题目语言配置"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div className="flex min-h-8 w-full items-center justify-between gap-2 lg:w-auto">
          <h2 className="text-foreground text-sm font-medium">语言配置</h2>
          {!desktop && saveStatus}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-2 max-lg:basis-full @xl:flex-none">
          {drafts.length === 1 ? (
            <span
              className="text-secondary-foreground min-w-0 truncate text-sm lg:max-w-48"
              title={displayName}
            >
              {displayName}
            </span>
          ) : (
            <SelectField
              label="编辑语言"
              labelPlacement="hidden"
              className="w-36 flex-1 @xl:flex-none"
              value={current?.id ?? ''}
              items={drafts.map((language) => ({
                value: language.id,
                label:
                  catalog.data?.find((item) => item.id === language.id)?.displayName ??
                  problem.allowedLanguages.find((item) => item.id === language.id)?.displayName ??
                  language.id,
              }))}
              onValueChange={setSelected}
            />
          )}
          {editable && current && drafts.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={save.isPending}
                render={
                  <Button
                    aria-label="当前语言操作"
                    title="当前语言操作"
                    variant="ghost"
                    size="icon-sm"
                  >
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                }
              />
              <DropdownMenuContent
                align="start"
                className="w-auto max-w-(--available-width) min-w-44"
              >
                <DropdownMenuItem variant="destructive" onClick={() => setRemoving(current.id)}>
                  移除 {displayName}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {editable ? (
            <SelectField
              label="添加语言"
              labelPlacement="hidden"
              className="w-28 shrink-0"
              placeholder="添加语言"
              value=""
              disabled={
                catalog.isPending ||
                catalog.isError ||
                save.isPending ||
                drafts.length >= 32 ||
                available.length === 0
              }
              items={available.map((item) => ({ value: item.id, label: item.displayName }))}
              onValueChange={(id) => {
                if (id && !drafts.some((item) => item.id === id)) {
                  save.reset();
                  setDrafts([...drafts, { id, starterCode: '', judgeTemplate: null }]);
                  setSelected(id);
                }
              }}
            />
          ) : null}
        </div>
        {desktop && <div className="ml-auto flex min-h-8 items-center">{saveStatus}</div>}
      </div>
      {added > 0 || removed > 0 ? (
        <p className="text-secondary-foreground text-xs" role="status">
          已保存 {saved.length} 门{added > 0 && ` · 待新增 ${added} 门`}
          {removed > 0 && ` · 待移除 ${removed} 门`}
        </p>
      ) : null}
      {blocked && dirty ? (
        <p className="text-secondary-foreground text-xs" role="status">
          {problem.visibility === 'PUBLIC'
            ? '请用顶栏「保存题面和语言并生效」，按顺序提交两项修改。'
            : '题面保存后将继续自动保存语言配置。'}
        </p>
      ) : null}
      {catalog.isError ? (
        <p className="text-destructive text-sm" role="alert">
          语言目录加载失败。
          <Button type="button" variant="ghost" onClick={() => void catalog.refetch()}>
            重试
          </Button>
        </p>
      ) : null}
      {visited && current ? (
        <div className="grid min-w-0 grid-cols-1 items-start gap-5 @3xl:grid-cols-2">
          {problem.codeMode === 'CORE' ? (
            <section aria-label="驱动代码" className="grid min-w-0 grid-cols-1 gap-2">
              <CodeBlockEditor
                caption={
                  <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 whitespace-normal">
                    <h3 className="text-foreground text-sm font-semibold">判题驱动</h3>
                    <span className="text-muted-foreground text-xs">必填</span>
                    {editable && !current.judgeTemplate?.trim() && driverSkeleton(current.id) ? (
                      <Button
                        type="button"
                        className="ml-auto"
                        variant="outline"
                        size="sm"
                        onClick={() => change('judgeTemplate', driverSkeleton(current.id) ?? '')}
                      >
                        填入骨架
                      </Button>
                    ) : null}
                  </div>
                }
                key={current.id}
                mode="code"
                size="compact"
                className="@3xl:[&_.cm-editor]:min-h-[clamp(12rem,38svh,24rem)]"
                language={editorSyntax(current.id)}
                value={current.judgeTemplate ?? ''}
                readOnly={!editable}
                aria-label={`${displayName} 驱动代码`}
                onChange={(value) => change('judgeTemplate', value)}
              />
              {editable && (driverStatus || !problem.testData || !calibrated) ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span role="status" className="text-xs text-amber-800 dark:text-amber-400">
                    {!current.judgeTemplate?.trim()
                      ? `请填写 ${displayName} 驱动代码。`
                      : isSkeleton
                        ? '仅填入驱动骨架，请补全读入、调用和输出逻辑。'
                        : prefix == null
                          ? '请先配置平台前缀。'
                          : !problem.testData
                            ? '驱动已填写，准备测试数据后可标定。'
                            : dirty
                              ? '驱动尚未保存，保存后再标定。'
                              : limits.isPending || limits.isError
                                ? '等待确认当前运行限制。'
                                : calibrated
                                  ? '驱动已修改，现有限制仍生效，建议重新标定。'
                                  : '驱动已填写，尚未标定。'}
                  </span>
                  {current.judgeTemplate?.trim() &&
                    prefix != null &&
                    !isSkeleton &&
                    (!problem.testData ? (
                      <Button variant="outline" onClick={onPrepareTestData}>
                        准备测试数据
                      </Button>
                    ) : known && !dirty && limits.isSuccess ? (
                      <Button variant="outline" onClick={() => onCalibrate(current.id)}>
                        {calibrated ? '重新标定' : '开始标定'} {displayName}
                      </Button>
                    ) : null)}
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
                  <h3 className="text-foreground text-sm font-semibold">学生起始代码</h3>
                  <span className="text-muted-foreground text-xs">
                    {problem.codeMode === 'CORE' ? '函数或类模板' : '完整程序模板'} · 可选
                  </span>
                </div>
              }
              key={current.id}
              mode="code"
              size="compact"
              className="@3xl:[&_.cm-editor]:min-h-[clamp(12rem,38svh,24rem)]"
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
                <details className="text-muted-foreground min-w-0 text-xs">
                  <summary className="cursor-pointer">
                    <span>前缀代码</span> · 平台共用，只读
                  </summary>
                  {prefix.trim() ? (
                    <pre className="mt-1 overflow-x-auto font-mono">{prefix}</pre>
                  ) : (
                    <p className="mt-1">平台已配置空白前缀。</p>
                  )}
                  <Link
                    className="text-primary mt-2 inline-flex underline underline-offset-4"
                    to="/admin/languages/$languageId"
                    params={{ languageId: current.id }}
                    target="_blank"
                    rel="noopener"
                  >
                    {displayName} 平台设置（新标签页）
                  </Link>
                </details>
              ) : catalog.isPending ? (
                <p className="text-muted-foreground text-xs">正在读取平台前缀…</p>
              ) : catalog.isError ? (
                <p className="text-muted-foreground text-xs">重试语言目录后可查看平台前缀。</p>
              ) : (
                <p className="text-muted-foreground text-xs leading-relaxed">
                  {displayName} 缺少平台前缀，暂不可作答。{' '}
                  <Link
                    className="text-primary underline underline-offset-4"
                    to="/admin/languages"
                    target="_blank"
                    rel="noopener"
                  >
                    查看平台语言目录（新标签页）
                  </Link>
                </p>
              )}
            </section>
          ) : null}
        </div>
      ) : null}
      {problem.testData ? (
        <div className="grid min-w-0 gap-2" aria-label="各语言运行限制">
          <h3 className="text-foreground text-sm">运行限制</h3>
          {limits.isPending ? <p className="text-muted-foreground text-xs">正在读取限制…</p> : null}
          {limits.isError ? (
            <p className="text-destructive text-xs" role="alert">
              {apiErrorMessage(limits.error, '限制读取失败。')}
              <Button type="button" variant="ghost" onClick={() => void limits.refetch()}>
                重试限制
              </Button>
            </p>
          ) : null}
          {limits.data?.map((limit) => (
            <div
              key={limit.languageId}
              className="text-secondary-foreground flex flex-wrap items-baseline gap-3 text-xs"
            >
              <span className="w-20">
                {problem.allowedLanguages.find((item) => item.id === limit.languageId)
                  ?.displayName ?? limit.languageId}
              </span>
              <span>{problemLimitSource(limit)}</span>
              {limit.cpuNs !== null && limit.memoryBytes !== null ? (
                <span className="font-mono">
                  {limit.cpuNs / 1_000_000} ms · {limit.memoryBytes / 1_048_576} MiB
                </span>
              ) : null}
              {limit.cpuCapped || limit.memoryCapped ? (
                <span className="text-amber-800 dark:text-amber-400">
                  {limit.cpuCapped ? '时间已截断 ' : ''}
                  {limit.memoryCapped ? '内存已截断' : ''}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <ConfirmationDialog
        open={removing !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemoving(undefined);
        }}
        title="移除这门语言？"
        description="保存后关闭这门语言的新作答入口，保留标定事实与历史提交；当前未保存的该语言代码会被移除。"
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
