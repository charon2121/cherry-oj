import { describe, expect, it } from 'vitest';

import { compareStatement, mergeStatement } from './statement-merge';

const sample = { editorId: 1, input: ' 1 2\n', output: '3', explanationMarkdown: '' };
const original = {
  title: '两数之和',
  statementMarkdown: '求和',
  inputDescriptionMarkdown: '两个数',
  outputDescriptionMarkdown: '和',
  constraintsMarkdown: '',
  hintMarkdown: '',
  difficulty: 'EASY' as const,
  tags: ['入门'],
  samples: [sample],
  starterCode: '旧代码',
};

describe('题面保存冲突', () => {
  it('保留未设置与空串的区别，不能把缩进和行末空格视为无变化', () => {
    const remote = {
      ...original,
      constraintsMarkdown: null,
      hintMarkdown: '    a + b  \n',
      samples: [{ ...sample, explanationMarkdown: null }],
    };
    const local = { ...original, hintMarkdown: 'a + b' };
    expect(compareStatement(original, local, remote)).toEqual([
      { field: 'constraintsMarkdown', preferred: 'remote', localChanged: false },
      { field: 'hintMarkdown', preferred: undefined, localChanged: true },
      { field: 'samples', preferred: 'remote', localChanged: false },
    ]);
  });

  it('预选各自独立的改动，非题面字段始终使用新版本', () => {
    const local = { ...original, title: '加法' };
    const remote = { ...original, hintMarkdown: '直接相加', starterCode: '新代码' };
    expect(compareStatement(original, local, remote)).toEqual([
      { field: 'title', preferred: 'local', localChanged: true },
      { field: 'hintMarkdown', preferred: 'remote', localChanged: false },
    ]);
    expect(mergeStatement(local, remote, new Set(['title']))).toEqual({ ...remote, title: '加法' });
  });
  it('双方修改同一字段必须显式选择，改成相同内容无需处理', () => {
    const local = { ...original, tags: ['基础'], title: '加法' };
    const remote = { ...original, tags: ['数学'], title: '加法' };
    expect(compareStatement(original, local, remote)).toEqual([
      { field: 'tags', localChanged: true, preferred: undefined },
    ]);
    expect(mergeStatement(local, remote, new Set())).toEqual(remote);
  });
  it('比较样例时忽略编辑器身份但严格区分空白与顺序', () => {
    const other = { ...sample, editorId: 2 };
    const local = { ...original, samples: [other] };
    expect(compareStatement(original, local, original)).toEqual([]);
    const trimmed = { ...other, input: '1 2' };
    const remote = { ...original, samples: [trimmed] };
    expect(compareStatement(original, local, remote)).toEqual([
      { field: 'samples', localChanged: false, preferred: 'remote' },
    ]);
    const sorted = { ...original, samples: [sample, trimmed] };
    const reversed = { ...original, samples: [trimmed, sample] };
    expect(compareStatement(original, sorted, reversed)).toEqual([
      { field: 'samples', localChanged: true, preferred: undefined },
    ]);
    expect(mergeStatement(sorted, reversed, new Set(['samples'])).samples).toEqual(sorted.samples);
  });
});
