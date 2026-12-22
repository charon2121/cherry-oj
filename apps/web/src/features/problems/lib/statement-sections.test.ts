import { expect, test } from 'vitest';

import { splitStatement } from './statement-sections';

test('导入样例按 Unicode 码点检查长度，保留末尾的补充平面字符', () => {
  const input = 'a'.repeat(1_048_575) + '🍒';
  const sample = (text: string) => splitStatement(`题面\n求和\n样例输入\n${text}\n样例输出\n1`);
  expect(sample(input).samples[0]?.input).toBe(input);
  expect(sample(input + '字').error).toContain('最多');
});

test('accepts mixed Markdown and standalone labels and preserves nested body formatting', () => {
  const source = [
    '## 题目描述',
    '',
    '求 **和**。',
    '### 子任务',
    '    输入格式',
    '',
    '输入说明：',
    '两个整数',
    '## 输出格式',
    '一个整数',
    '数据范围',
    '0 到 9',
    '提示',
    '先读入',
  ].join('\r\n');
  expect(splitStatement(source)).toEqual({
    samples: [],
    parts: [
      { field: 'statementMarkdown', text: '求 **和**。\n### 子任务\n    输入格式' },
      { field: 'inputDescriptionMarkdown', text: '两个整数' },
      { field: 'outputDescriptionMarkdown', text: '一个整数' },
      { field: 'constraintsMarkdown', text: '0 到 9' },
      { field: 'hintMarkdown', text: '先读入' },
    ],
  });
});

test('never splits on headings inside a fenced block or in the middle of a sentence', () => {
  const code = '正文含有输入说明。\n\n~~~~text\n## 输入格式\n~~~\n输出说明\n~~~~';
  expect(splitStatement(code + '\n## 提示\n见上文').parts).toEqual([
    { field: 'statementMarkdown', text: code },
    { field: 'hintMarkdown', text: '见上文' },
  ]);
  expect(splitStatement('直接填写正文\n输出格式\n答案').parts).toHaveLength(2);
});

test('blocks ambiguous duplicates, unclosed fences, empty sections and separate samples without partial changes', () => {
  for (const source of [
    '题目描述\n\n输入格式',
    '新的内容\n题目正文\n正文',
    '输入格式\nn\n输入说明\nm',
    '~~~js\n输入说明',
    '正文\n## 样例输入 1\n123',
  ]) {
    const result = splitStatement(source);
    expect(result.parts).toEqual([]);
    expect(result.error).toBeTruthy();
  }
  expect(splitStatement('')).toEqual({ parts: [], samples: [] });
});

test('pairs numbered samples, keeping whitespace, empty sides, literal fenced headings and explanations', () => {
  const source = [
    '题面',
    '计算和。',
    '## 输入样例 #1',
    '~~~text',
    '  12  ',
    '输出格式',
    '',
    '~~~',
    '',
    '## 样例输出 1',
    '  ',
    '## 样例解释',
    '只输出空格。',
    '## 样例输入 2',
    '## 输出样例 2',
    '0',
    '## 提示',
    '不用循环',
  ].join('\n');
  expect(splitStatement(source)).toEqual({
    parts: [
      { field: 'statementMarkdown', text: '计算和。' },
      { field: 'hintMarkdown', text: '不用循环' },
    ],
    samples: [
      { input: '  12  \n输出格式\n', output: '  ', explanationMarkdown: '只输出空格。' },
      { input: '', output: '0', explanationMarkdown: null },
    ],
  });
});
test('rejects ambiguous or empty sample groups before making any edit', () => {
  for (const source of [
    '样例输入\n样例输出',
    '输入样例1\nx\n输出样例2\ny',
    '输出样例\n1',
    '样例输入\n~~~\nabc\n~~~\nmore\n样例输出\n0',
    '样例输入\n1\n样例输出\n2\n样例解释 3\ntext',
  ]) {
    const result = splitStatement(source);
    expect(result.error).toBeTruthy();
    expect(result.samples).toEqual([]);
    expect(result.parts).toEqual([]);
  }
});
