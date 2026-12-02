import type {
  AdminProblem,
  AdminProblemLanguage,
  PublishCheck,
  PublishCheckItem,
} from '@/generated/api';

export function getPublishCheckLanguage(
  check: PublishCheck,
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
