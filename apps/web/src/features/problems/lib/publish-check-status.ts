import type {
  AdminProblem,
  AdminProblemLanguage,
  PublishCheck,
  PublishCheckItem,
} from '@/generated/api';

export const publishContentLabels = {
  title: '题目标题',
  statementMarkdown: '题目正文',
  inputDescriptionMarkdown: '输入说明',
  outputDescriptionMarkdown: '输出说明',
} as const;

export type PublishContentField = keyof typeof publishContentLabels;

export type PublishDraftIssues = Readonly<{
  missingFields: readonly PublishContentField[];
  emptySampleOrdinals: readonly number[];
  hasSamples: boolean;
}>;

export type WorkbenchPublishCheck = Omit<PublishCheck, 'checks'> & {
  checks: readonly PublishCheckItem[];
};

export function getDraftPublishIssues(
  content: Record<PublishContentField, string> & {
    samples: readonly { input: string; output: string; intentionallyEmpty?: boolean }[];
  },
): PublishDraftIssues {
  const fields: PublishContentField[] = [
    'title',
    'statementMarkdown',
    'inputDescriptionMarkdown',
    'outputDescriptionMarkdown',
  ];
  return {
    missingFields: fields.filter((field) => !content[field].trim()),
    emptySampleOrdinals: content.samples.flatMap((sample, index) =>
      sample.input === '' && sample.output === '' && !sample.intentionallyEmpty ? [index + 1] : [],
    ),
    hasSamples: content.samples.length > 0,
  };
}

export function getEffectivePublishCheck(
  check: PublishCheck | undefined,
  draftIssues: PublishDraftIssues,
): WorkbenchPublishCheck | undefined {
  if (!check) return undefined;

  const checks = check.checks.map((item) => {
    if (item.code === 'CONTENT' && draftIssues.missingFields.length > 0) {
      return { ...item, passed: false, message: '题面有必填字段待填写。' };
    }
    if (item.code === 'SAMPLES') {
      if (!draftIssues.hasSamples) {
        return { ...item, passed: false, message: '至少需要一个样例。' };
      }
      if (draftIssues.emptySampleOrdinals.length > 0) {
        return { ...item, passed: false, message: '这些样例的输入和输出均为空。' };
      }
    }
    return item;
  });

  return { ...check, ready: check.ready && checks.every((item) => item.passed), checks };
}

export function getPublishCheckLanguage(
  check: Pick<PublishCheck, 'languages'>,
  languages: AdminProblem['allowedLanguages'],
): AdminProblemLanguage | undefined {
  const candidate = check.languages?.find((language) => language.ready) ?? check.languages?.[0];
  return candidate
    ? languages.find((language) => language.id === candidate.languageId)
    : languages[0];
}

export function hasLocalLanguageIssue(
  codeMode: AdminProblem['codeMode'],
  language: AdminProblemLanguage | undefined,
): boolean {
  return (
    !language ||
    (codeMode === 'CORE' && (!language.judgeTemplate?.trim() || language.solutionPrefix == null))
  );
}

export function getPublishCheckStatus(
  item: PublishCheckItem,
  waitsForTestData: boolean,
  hasLanguageIssue: boolean,
): 'passed' | 'waiting' | 'failed' {
  if (item.passed) return 'passed';
  if (
    waitsForTestData &&
    (item.code === 'CALIBRATION' ||
      item.code === 'ONLINE_JUDGE_NODE' ||
      (item.code === 'LANGUAGE' && !hasLanguageIssue))
  ) {
    return 'waiting';
  }
  return 'failed';
}
