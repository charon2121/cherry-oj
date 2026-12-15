export const problemTitleLimit = 512;
export const problemSlugLimit = 128;

export function validProblemSlug(value: string) {
  return value.length <= problemSlugLimit && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

// 只在用户主动要求时生成。已有标识（含导入的原标识）优先作为前缀，方便解决重名。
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
