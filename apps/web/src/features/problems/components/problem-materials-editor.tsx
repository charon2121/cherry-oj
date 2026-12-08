import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { CodeBlockEditor } from '@/components/ui/code-block-editor';
import { SelectField } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Text } from '@/components/ui/typography';
import type { AdminProblem } from '@/generated/api';

import type { MaterialDraft } from '../api/problem-package-api';

function emptyRecipe(problem: AdminProblem) {
  return JSON.stringify(
    {
      generatorSource: null,
      validatorSource: null,
      oracleSource: null,
      answerLanguageId: problem.allowedLanguages[0]?.id ?? null,
      cases: problem.samples.map(({ ordinal }) => ({
        name: 'sample-' + ordinal,
        generatorInput: '',
        oracle: true,
        sampleOrdinal: ordinal,
      })),
      languages: problem.allowedLanguages.map(({ id, solutionPrefix }) => ({
        languageId: id,
        solutionPrefix: solutionPrefix ?? null,
        limits: null,
        wrongSolutions: [],
      })),
    },
    null,
    2,
  );
}

export function ProblemMaterialsEditor({
  problem,
  value,
  readOnly,
  onChange,
}: {
  problem: AdminProblem;
  value: MaterialDraft;
  readOnly: boolean;
  onChange: (value: MaterialDraft) => void;
}) {
  const [selection, setSelection] = useState<string>();
  const languages = Array.from(
    new Set([
      ...problem.allowedLanguages.map(({ id }) => id),
      ...value.references.map(({ languageId }) => languageId),
    ]),
  );
  const language = selection && languages.includes(selection) ? selection : languages[0];
  const reference =
    value.references.find((item) => item.languageId === language)?.referenceSource ?? '';
  function changeSource(source: string) {
    if (!language) return;
    const found = value.references.some((item) => item.languageId === language);
    const entry = { languageId: language, referenceSource: source || null };
    onChange({
      ...value,
      references: found
        ? value.references.map((item) => (item.languageId === language ? entry : item))
        : [...value.references, entry],
    });
  }
  return (
    <Tabs defaultValue="reference" className="gap-3">
      <TabsList aria-label="出题材料分类">
        <TabsTrigger value="reference">标程</TabsTrigger>
        <TabsTrigger value="recipe">生成方案</TabsTrigger>
        <TabsTrigger value="limits">限额建议</TabsTrigger>
      </TabsList>
      <TabsContent value="reference" className="grid min-w-0 gap-3">
        <SelectField
          label="标程语言"
          value={language ?? ''}
          items={languages.map((id) => ({
            value: id,
            label: problem.allowedLanguages.find((item) => item.id === id)?.displayName ?? id,
          }))}
          onValueChange={(id) => {
            if (id) setSelection(id);
          }}
        />
        <CodeBlockEditor
          key={language}
          mode="code"
          caption="参考程序"
          aria-label="参考程序源码"
          readOnly={readOnly}
          language={
            language === 'cpp' || language === 'java' || language === 'python' ? language : 'plain'
          }
          placeholder={
            problem.codeMode === 'CORE'
              ? '填写核心代码，平台前缀由生成方案单独保存。'
              : '填写这道题的完整参考程序。'
          }
          value={reference}
          onChange={changeSource}
        />
        <Text size="xs" tone="muted">
          保存在这道题的私有材料中，导出时随题包迁移。
        </Text>
      </TabsContent>
      <TabsContent value="recipe" className="grid min-w-0 gap-3">
        {value.authoring.trim() === 'null' && !readOnly ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Text size="sm" tone="muted">
              尚未保存生成方案。
            </Text>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onChange({ ...value, authoring: emptyRecipe(problem) })}
            >
              按题目生成模板
            </Button>
          </div>
        ) : null}
        <CodeBlockEditor
          mode="code"
          caption="生成方案 JSON"
          aria-label="生成方案 JSON"
          size="compact"
          readOnly={readOnly}
          value={value.authoring}
          onChange={(authoring) => onChange({ ...value, authoring })}
        />
        <Text size="xs" tone="muted">
          按判题顺序填写生成点。允许分次保存，材料齐全后可以从头重建。
        </Text>
      </TabsContent>
      <TabsContent value="limits" className="grid min-w-0 gap-3">
        <CodeBlockEditor
          mode="code"
          caption="限额建议 JSON"
          aria-label="限额建议 JSON"
          size="compact"
          readOnly={readOnly}
          value={value.limitHints}
          onChange={(limitHints) => onChange({ ...value, limitHints })}
        />
        <Text size="xs" tone="muted">
          CPU 和墙钟使用纳秒，内存使用字节。正式判题限额须在本站标定。
        </Text>
      </TabsContent>
    </Tabs>
  );
}
