import { driverSkeleton } from '@/features/languages/language';
import type {
  AdminLanguageSetting,
  AdminProblem,
  ProblemLanguageInput,
  PublishLanguageCheck,
} from '@/generated/api';

export type DriverEdit = { calibrationId: string | undefined; before: string | null };

// 逐语言检查是作答能力的唯一依据。旧接口缺少分项时只展示配置事实。
export function languageReadiness(check: PublishLanguageCheck | undefined, hasData: boolean) {
  if (!check) return '已配置';
  if (!hasData) return '待准备数据';
  if (check.ready) return '可作答';
  const failed = (code: string) => check.checks.some((item) => item.code === code && !item.passed);
  if (failed('ONLINE_JUDGE_NODE')) return '节点离线';
  if (failed('LANGUAGE')) return '待检查';
  if (failed('CALIBRATION')) return '待标定';
  return '待检查';
}

// 这里只判断题目配置。能否作答还取决于标定和判题节点，由公开检查报告。
function driverIssue(
  language: ProblemLanguageInput,
  prefix: string | null | undefined,
  changed: boolean,
) {
  const source = language.judgeTemplate?.trim();
  if (!source) return '缺驱动';
  if (source === driverSkeleton(language.id)?.trim()) return '仅有骨架';
  if (prefix == null) return '缺平台前缀';
  if (changed) return '驱动待验证';
  return undefined;
}

export function problemLanguageOptions({
  problem,
  catalog,
  drafts,
  saved,
  edited,
  validated,
}: {
  problem: Pick<AdminProblem, 'allowedLanguages' | 'codeMode'>;
  catalog: readonly AdminLanguageSetting[] | undefined;
  drafts: readonly ProblemLanguageInput[];
  saved: readonly ProblemLanguageInput[];
  edited: Record<string, DriverEdit>;
  validated: Record<string, string>;
}) {
  // 题目语言按展示顺序排在前面。待移除项在保存前仍属于题目，目录暂不可用时也要能看见。
  const ids = new Set([...drafts, ...saved, ...(catalog ?? [])].map(({ id }) => id));
  return Array.from(ids, (id) => {
    const draft = drafts.find((item) => item.id === id);
    const original = saved.find((item) => item.id === id);
    const known = problem.allowedLanguages.find((item) => item.id === id);
    const platform = catalog?.find((item) => item.id === id);
    const prefix = platform?.solutionPrefix ?? known?.solutionPrefix;
    const edit = edited[id];
    const changed =
      !!edit && edit.calibrationId === validated[id] && edit.before !== draft?.judgeTemplate;
    const issue =
      draft && problem.codeMode === 'CORE' ? driverIssue(draft, prefix, changed) : undefined;
    const change = !draft
      ? original && '待移除'
      : !original
        ? '待新增'
        : draft.starterCode !== original.starterCode ||
            draft.judgeTemplate !== original.judgeTemplate
          ? '未保存'
          : undefined;
    return {
      id,
      displayName: platform?.displayName ?? known?.displayName ?? id,
      draft,
      original,
      prefix,
      issue,
      change,
    };
  });
}
