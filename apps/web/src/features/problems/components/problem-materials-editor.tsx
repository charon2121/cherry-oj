import { Button, Tabs, Typography } from '@heroui/react';
import { useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { SelectField } from '@/components/select-field';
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
  const languageName =
    problem.allowedLanguages.find((item) => item.id === language)?.displayName ?? language;
  const reference =
    value.references.find((item) => item.languageId === language)?.referenceSource ?? '';
  const referenceCaption =
    problem.codeMode === 'CORE' ? '标准解答 · 核心函数或类' : '标准解答 · 完整程序';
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
    <Tabs variant="secondary" defaultSelectedKey="reference" className="min-w-0 gap-3">
      <Tabs.ListContainer className="max-w-full shrink-0">
        <Tabs.List aria-label="出题材料分类">
          <Tabs.Tab id="reference" className="w-auto">
            标程
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="recipe" className="w-auto">
            生成方案
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="limits" className="w-auto">
            限额建议
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>
      <Tabs.Panel id="reference" className="mt-0 grid min-h-0 min-w-0 gap-3 p-0 text-sm">
        <SelectField
          label="标程语言"
          searchLabel="搜索语言"
          searchKeys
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
          caption={referenceCaption}
          aria-label={referenceCaption}
          dialogTitle={languageName ? `${languageName} ${referenceCaption}` : referenceCaption}
          readOnly={readOnly}
          language={
            language === 'cpp' || language === 'java' || language === 'python' ? language : 'plain'
          }
          value={reference}
          onChange={changeSource}
        />
      </Tabs.Panel>
      <Tabs.Panel id="recipe" className="mt-0 grid min-h-0 min-w-0 gap-3 p-0 text-sm">
        {value.authoring.trim() === 'null' && !readOnly ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Typography type="body-sm" color="muted" className="min-w-0">
              尚未保存生成方案。
            </Typography>
            <Button
              variant="outline"
              onPress={() => onChange({ ...value, authoring: emptyRecipe(problem) })}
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
      </Tabs.Panel>
      <Tabs.Panel id="limits" className="mt-0 grid min-h-0 min-w-0 gap-3 p-0 text-sm">
        <CodeBlockEditor
          mode="code"
          caption="限额建议 JSON · 时间 ns / 内存 B"
          aria-label="限额建议 JSON · 时间 ns / 内存 B"
          size="compact"
          readOnly={readOnly}
          value={value.limitHints}
          onChange={(limitHints) => onChange({ ...value, limitHints })}
        />
      </Tabs.Panel>
    </Tabs>
  );
}
