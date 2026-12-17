import { EditorState, StateEffect } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { minimalSetup } from 'codemirror';

type Snapshot = {
  state: EditorState;
  scroll: ReturnType<EditorView['scrollSnapshot']>;
};

// 测试点可达上千组，只在所属工作台内保留最近几个文档。草稿仍由表单持有。
const maxRecentDocuments = 8;
const historyOnly = [minimalSetup, EditorState.allowMultipleSelections.of(true)];

export class EditorSessions {
  private readonly snapshots = new Map<string, Snapshot>();

  take(id: string, value: string) {
    const snapshot = this.snapshots.get(id);
    this.snapshots.delete(id);
    // 刷新或放弃了草稿时，以外部内容为准，不允许撤销回上一份文档。
    return snapshot?.state.doc.toString() === value ? snapshot : undefined;
  }

  put(id: string, view: EditorView) {
    // 移除旧的 React 回调、查找面板、语言分析器和视图插件，避免它们持有整组文件。
    const state = view.state.update({ effects: StateEffect.reconfigure.of(historyOnly) }).state;
    this.snapshots.set(id, { state, scroll: view.scrollSnapshot() });
    if (this.snapshots.size > maxRecentDocuments) {
      const oldest = this.snapshots.keys().next();
      if (!oldest.done) this.snapshots.delete(oldest.value);
    }
  }
}

export type EditorSession = Readonly<{ sessions: EditorSessions; id: string }>;
