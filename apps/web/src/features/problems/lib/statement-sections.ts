import type { AdminProblem, AdminProblemSample } from '@/generated/api';
import { problemTextLimits } from '@/generated/problem-text-limits';
import { fitsCodePoints } from '@/lib/source-size';

export const sectionLabels = {
  statementMarkdown: '题目正文',
  inputDescriptionMarkdown: '输入说明',
  outputDescriptionMarkdown: '输出说明',
  constraintsMarkdown: '数据范围',
  hintMarkdown: '提示',
} as const;

export type StatementKey = keyof typeof sectionLabels;
export type StatementMarkdown = Pick<AdminProblem, StatementKey>;
export type StatementPart = { field: StatementKey; text: string };

const fields = new Map<string, StatementKey>([
  ['题目描述', 'statementMarkdown'],
  ['题目正文', 'statementMarkdown'],
  ['题面', 'statementMarkdown'],
  ['输入说明', 'inputDescriptionMarkdown'],
  ['输入格式', 'inputDescriptionMarkdown'],
  ['输出说明', 'outputDescriptionMarkdown'],
  ['输出格式', 'outputDescriptionMarkdown'],
  ['数据范围', 'constraintsMarkdown'],
  ['数据限制', 'constraintsMarkdown'],
  ['提示', 'hintMarkdown'],
  ['解题提示', 'hintMarkdown'],
]);

export const maxProblemSamples = 100;
export type SampleContent = Omit<AdminProblemSample, 'ordinal'>;
type SplitResult = { parts: StatementPart[]; samples: SampleContent[]; error?: string };
type Section = {
  field: StatementKey | 'input' | 'output' | 'explanation';
  ordinal?: string;
  lines: string[];
};
function invalid(error: string): SplitResult {
  return { parts: [], samples: [], error };
}

export function sampleFits({ input, output, explanationMarkdown }: SampleContent) {
  return [input, output, explanationMarkdown].every(
    (text) => text === null || fitsCodePoints(text, problemTextLimits.sampleCodePoints),
  );
}

function headingFor(line: string): Section | undefined {
  const heading = line
    .replace(/^ {0,3}(?:#{1,6}[ \t]+)?/, '')
    .trimEnd()
    .replace(/[:：]$/, '')
    .trimEnd();
  const key = fields.get(heading);
  if (key) return { field: key, lines: [] };
  const sample = /^(样例输入|输入样例|样例输出|输出样例|样例解释|样例说明)(?:\s*#?(\d+))?$/.exec(
    heading,
  );
  if (!sample?.[1]) return undefined;
  const label = sample[1];
  return {
    field: label.includes('输入') ? 'input' : label.includes('输出') ? 'output' : 'explanation',
    ordinal: sample[2] ?? '',
    lines: [],
  };
}

function markdown(lines: string[]) {
  const first = lines.findIndex((line) => line.trim());
  if (first < 0) return '';
  return lines.slice(first, lines.findLastIndex((line) => line.trim()) + 1).join('\n');
}

const openFence = /^ {0,3}(\x60{3,}|~{3,})/;
function closesFence(line: string, fence: string) {
  const marker = /^ {0,3}(~+|\x60+)\s*$/.exec(line)?.[1];
  return marker?.startsWith(fence);
}

// 普通样例按行原样拼回。只有整段由一个代码块包住时才去掉围栏，保留其中的空格和空行。
function sampleText(lines: string[]) {
  const first = lines.findIndex((line) => line.trim());
  const fence = openFence.exec(lines[first] ?? '')?.[1];
  if (!fence) return lines.join('\n');
  const end = lines.findIndex((line, index) => index > first && closesFence(line, fence));
  if (end < 0 || lines.slice(end + 1).some((line) => line.trim())) return undefined;
  return lines.slice(first + 1, end).join('\n');
}

/** 只把独立成行的章节名作为边界。保留未知小标题和代码围栏中的原文。 */
export function splitStatement(source: string): SplitResult {
  const sections: Section[] = [];
  const preamble: Section = { field: 'statementMarkdown', lines: [] };
  let current = preamble;
  let fence: string | undefined;
  for (const line of source.split(/\r\n?|\n/)) {
    if (fence) {
      current.lines.push(line);
      if (closesFence(line, fence)) fence = undefined;
      continue;
    }
    fence = openFence.exec(line)?.[1];
    const heading = headingFor(line);
    if (!heading) {
      current.lines.push(line);
      continue;
    }
    if (current !== preamble || current.lines.some((item) => item.trim())) sections.push(current);
    current = heading;
  }
  if (fence) return invalid('代码块尚未结束，请补上结尾的代码围栏。');
  sections.push(current);

  const parts: StatementPart[] = [];
  const samples: SampleContent[] = [];
  const seen = new Set<StatementKey>();
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (!section) continue;
    const { field, lines, ordinal } = section;
    if (field === 'output' || field === 'explanation')
      return invalid('请按「样例输入」「样例输出」「样例解释」的顺序填写，解释可省略。');
    if (field === 'input') {
      const next = sections[++i];
      if (next?.field !== 'output' || next.ordinal !== ordinal)
        return invalid('每个「样例输入」后需要一个「样例输出」。如有编号，两个编号应一致。');
      const input = sampleText(lines);
      const output = sampleText(next.lines);
      if (input === undefined || output === undefined)
        return invalid('样例输入或输出只能放一个代码块。请将补充说明移到「样例解释」。');
      if (input === '' && output === '') return invalid('请填写样例输入或输出，至少保留一侧。');
      const note = sections[i + 1];
      let explanationMarkdown: string | null = null;
      if (note?.field === 'explanation') {
        if (note.ordinal && note.ordinal !== ordinal)
          return invalid('样例解释的编号与输入输出不一致。');
        explanationMarkdown = markdown(note.lines);
        i++;
      }
      const sample = { input, output, explanationMarkdown };
      if (!sampleFits(sample))
        return invalid(
          `每份样例输入、输出和解释最多 ${problemTextLimits.sampleCodePoints} 个字符。`,
        );
      samples.push(sample);
      continue;
    }
    if (seen.has(field)) return invalid('「' + sectionLabels[field] + '」出现多次，请合并为一段。');
    seen.add(field);
    const text = markdown(lines);
    if (text) parts.push({ field, text });
  }
  if (source.trim() && !parts.length && !samples.length) return invalid('请在章节标题下填入内容。');
  return { parts, samples };
}
