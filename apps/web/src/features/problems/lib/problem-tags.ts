export const validProblemTag = (tag: string) => !!tag.trim() && [...tag].length <= 32;

// API 用重复的 tag 参数。搜索框保留逗号分隔快捷输入，标签名中的逗号可通过反斜杠转义。
export function formatTagFilter(tags: string[]) {
  return tags.map((tag) => tag.replace(/[\\,，]/gu, '\\$&')).join(', ');
}

export function parseTagFilter(text: string) {
  const tags = new Set<string>();
  let current = '';
  for (const part of text.matchAll(/\\[\\,，]|./gsu)) {
    const token = part[0];
    if (token === ',' || token === '，') {
      if (current.trim()) tags.add(current.trim());
      current = '';
    } else {
      current += token.startsWith('\\') && token.length > 1 ? token.slice(1) : token;
    }
  }
  if (current.trim()) tags.add(current.trim());
  return [...tags];
}
