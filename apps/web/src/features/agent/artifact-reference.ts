import type { AgentArtifact } from '@/generated/api';

const format = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'medium',
  hour12: false,
});
export function reference(item: AgentArtifact) {
  return `${item.title} · ${format.format(new Date(item.createdAt))}`;
}

// 对齐 AgentContext 的直接引用长度，按 Unicode 码点而非 UTF-16 单元计数。
export function referenceHint(body: string, canRead: boolean) {
  if ([...body].length <= 12000) return '';
  return canRead
    ? '长文仅直接带入开头，后文需分段读取。可以指定章节。'
    : '长文仅直接带入开头。未授权续读，请把关键段落放进消息。';
}
