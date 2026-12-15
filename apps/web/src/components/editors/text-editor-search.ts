import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { type EditorView, type Panel, runScopeHandlers } from '@codemirror/view';

import { buttonVariants } from '@/components/ui/button';
import { inputClassName } from '@/components/ui/input';
import { cn } from '@/lib/utils';

function createSearchPanel(view: EditorView): Panel {
  const document = view.dom.ownerDocument;
  const field = (label: string) => {
    const input = document.createElement('input');
    input.className = cn(inputClassName, 'w-auto min-w-28 flex-1');
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    // Enter belongs to the search panel, even inside the problem editor's form.
    input.setAttribute('form', '');
    return input;
  };
  const button = (label: string, onClick: () => void, text = label) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = cn(buttonVariants({ size: 'default', variant: 'ghost' }), 'h-7 px-1.5');
    element.textContent = text;
    element.setAttribute('aria-label', label);
    element.addEventListener('click', onClick);
    return element;
  };
  const checkbox = (label: string) => {
    const element = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'accent-primary focus-visible:outline-ring focus-visible:outline-2';
    input.setAttribute('form', '');
    element.className = 'text-secondary-foreground inline-flex items-center gap-1.5 text-xs';
    element.append(input, label);
    return { element, input };
  };

  const findField = field('查找内容');
  findField.setAttribute('main-field', 'true');
  const replaceField = field('替换为');
  const caseSensitive = checkbox('区分大小写');
  const wholeWord = checkbox('全字匹配');
  const regexp = checkbox('正则表达式');
  const matchOptions = document.createElement('div');
  matchOptions.className = 'flex flex-wrap gap-x-3 gap-y-1';
  matchOptions.append(caseSensitive.element, wholeWord.element, regexp.element);

  const replaceRow = document.createElement('div');
  replaceRow.className = 'flex flex-wrap items-center gap-1';
  replaceRow.hidden = true;
  const toggleReplace = button(
    '显示替换',
    () => setReplaceVisible(replaceRow.hidden === true),
    '替换',
  );
  toggleReplace.setAttribute('aria-expanded', 'false');

  function setReplaceVisible(visible: boolean) {
    replaceRow.hidden = !visible;
    toggleReplace.setAttribute('aria-label', visible ? '隐藏替换' : '显示替换');
    toggleReplace.setAttribute('aria-expanded', String(visible));
    if (visible) replaceField.focus();
  }

  const findActions = document.createElement('div');
  findActions.className = 'flex flex-wrap items-center gap-0.5';
  findActions.append(
    button('上一项', () => findPrevious(view)),
    button('下一项', () => findNext(view)),
    toggleReplace,
    button('关闭查找', () => closeSearchPanel(view), '关闭'),
  );

  const replaceActions = document.createElement('div');
  replaceActions.className = 'flex flex-wrap items-center gap-0.5';
  replaceActions.append(
    button('替换', () => replaceNext(view)),
    button('全部替换', () => replaceAll(view)),
  );

  const findRow = document.createElement('div');
  findRow.className = 'flex flex-wrap items-center gap-1';
  findRow.append(findField, findActions);
  replaceRow.append(replaceField, replaceActions);

  const dom = document.createElement('div');
  dom.className = 'grid gap-2 px-3 py-2';
  dom.setAttribute('role', 'group');
  dom.setAttribute('aria-label', '编辑器查找');
  dom.append(findRow, replaceRow, matchOptions);

  function syncQuery(query: SearchQuery) {
    if (findField.value !== query.search) findField.value = query.search;
    if (replaceField.value !== query.replace) replaceField.value = query.replace;
    caseSensitive.input.checked = query.caseSensitive;
    wholeWord.input.checked = query.wholeWord;
    regexp.input.checked = query.regexp;
    toggleReplace.hidden = view.state.readOnly;
    if (view.state.readOnly && !replaceRow.hidden) setReplaceVisible(false);
  }

  dom.addEventListener('input', () => {
    const query = new SearchQuery({
      search: findField.value,
      replace: replaceField.value,
      caseSensitive: caseSensitive.input.checked,
      wholeWord: wholeWord.input.checked,
      regexp: regexp.input.checked,
    });
    if (!query.eq(getSearchQuery(view.state))) {
      view.dispatch({ effects: setSearchQuery.of(query) });
    }
  });
  dom.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      if (closeSearchPanel(view)) {
        event.preventDefault();
        // The editor can itself be inside the calibration dialog.
        event.stopPropagation();
      }
      return;
    }
    if (runScopeHandlers(view, event, 'search-panel')) {
      event.preventDefault();
      return;
    }
    if (event.key !== 'Enter') return;
    if (event.target === findField) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(view);
    } else if (event.target === replaceField) {
      event.preventDefault();
      replaceNext(view);
    }
  });

  syncQuery(getSearchQuery(view.state));
  return {
    dom,
    top: true,
    mount() {
      findField.focus();
      findField.select();
    },
    update(update) {
      if (update.state.readOnly !== update.startState.readOnly) {
        syncQuery(getSearchQuery(update.state));
      }
      for (const transaction of update.transactions) {
        for (const effect of transaction.effects) {
          if (effect.is(setSearchQuery)) syncQuery(effect.value);
        }
      }
    },
  };
}

export const editorSearch = [
  search({ top: true, createPanel: createSearchPanel }),
  EditorState.phrases.of({
    'Go to line': '跳转到行',
    go: '跳转',
    close: '关闭',
    'current match': '当前匹配项',
    'on line': '所在行',
    'replaced $ matches': '已替换 $ 项',
    'replaced match on line $': '已替换第 $ 行的匹配项',
  }),
];
