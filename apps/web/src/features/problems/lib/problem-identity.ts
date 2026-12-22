import { problemTextLimits } from '@/generated/problem-text-limits';

export const problemTitleLimit = problemTextLimits.titleCodePoints;
export const problemSlugLimit = 128;

// 题包和管理接口按 Unicode 码点计数。原生 maxLength 会把一个补充平面字符算成两个。
export function problemTitleState(title: string) {
  const length = [...title.trim()].length;
  const error =
    length === 0
      ? '标题不能为空，填写之前修改不会保存。'
      : length > problemTitleLimit
        ? `标题不能超过 ${problemTitleLimit} 个字符。`
        : undefined;
  return { length, error };
}

export function validProblemSlug(value: string) {
  return value.length <= problemSlugLimit && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function randomSlugSuffix() {
  return (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0).toString(36).padStart(7, '0');
}

// 已有标识（含导入的原标识）优先作为前缀，方便解决重名。
export function suggestProblemSlug(title: string, current: string, suffix: string) {
  const base = (current.trim() || title)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (!current && base) return base.slice(0, problemSlugLimit).replace(/-$/, '');
  const prefix = base.slice(0, problemSlugLimit - suffix.length - 1).replace(/-$/, '');
  return (prefix || 'problem') + '-' + suffix;
}
