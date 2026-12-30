import { Tabs, Typography } from '@heroui/react';
import { z } from 'zod';

import type { AgentVerifyDriverArguments } from '@/generated/api';
import { driverLimits, languageIdPattern } from '@/generated/states';

import { driverVerificationSchema } from '../api/schemas';
import { DataVersions, Program, TextBlock } from './operation-fields';
import { ExecutionBreakdown } from './verification-summary';

const language = z.string().regex(languageIdPattern);
const control = z
  .string()
  .min(1)
  .max(driverLimits.sourceLength)
  .refine((source) => source.trim().length > 0);
const side = z
  .string()
  .refine((text) => new TextEncoder().encode(text).length <= driverLimits.caseBytes);
const verification = z
  .strictObject({
    problemId: z.uuid(),
    languageId: language,
    referenceSource: control,
    wrongSource: control,
    cases: z
      .array(z.strictObject({ input: side, expected: side }))
      .min(1)
      .max(driverLimits.cases),
  })
  .refine(
    ({ referenceSource, wrongSource }) => referenceSource.trim() !== wrongSource.trim(),
  ) satisfies z.ZodType<AgentVerifyDriverArguments>;

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const basis = z.strictObject({
  rowVersion: z.int().nonnegative(),
  languageId: language,
  fingerprint: digest,
  testDataDigest: digest,
  testcaseCount: z.int().min(1).max(driverLimits.formal),
  attempts: z.int().min(0).lt(driverLimits.attempts),
});

export function driverReview(problemId: string | null, args: unknown, baseline: unknown) {
  const request = verification.safeParse(args).data;
  const before = basis.safeParse(baseline).data;
  if (
    !request ||
    !before ||
    request.problemId !== problemId ||
    request.languageId !== before.languageId
  )
    return;
  return { request, before };
}

export function DriverReview({
  plan,
  displayName,
  result,
}: {
  plan: NonNullable<ReturnType<typeof driverReview>>;
  displayName: string;
  result: unknown;
}) {
  const { before, request } = plan;
  const { cases, referenceSource, wrongSource } = request;
  const outcome = driverVerificationSchema.safeParse(result).data;
  return (
    <>
      <div className="grid min-w-0 gap-1">
        <Typography type="h6" className="tabular-nums">
          {displayName} · 第 {before.attempts + 1} 轮
          {outcome && ` · ${outcome.passed}/${outcome.total} 项符合预期`}
        </Typography>
        {outcome ? (
          <ExecutionBreakdown proof={outcome} />
        ) : (
          <Typography type="body-sm" color="muted">
            {cases.length} 组边界用例和 {before.testcaseCount} 组正式数据，正确解每组应为
            AC，错解每组应为 WA。
          </Typography>
        )}
      </div>
      <Tabs className="min-w-0">
        <Tabs.ListContainer className="max-w-full">
          <Tabs.List
            aria-label="驱动验证内容"
            className="[&_[role=tab]]:whitespace-nowrap [&_[role=tab]]:max-sm:px-1"
          >
            <Tabs.Tab id="reference">
              正确解
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="wrong">
              错解
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="edges">
              边界用例
              <Tabs.Indicator />
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>
        <Tabs.Panel id="reference" className="min-w-0">
          <Program title={displayName + ' 正确解'} source={referenceSource} />
        </Tabs.Panel>
        <Tabs.Panel id="wrong" className="min-w-0">
          <Program title={displayName + ' 错解'} source={wrongSource} />
        </Tabs.Panel>
        <Tabs.Panel id="edges" className="min-w-0">
          <ExampleCases cases={cases} />
        </Tabs.Panel>
      </Tabs>
      <DataVersions
        values={{
          problemId: request.problemId,
          rowVersion: before.rowVersion,
          testDataDigest: before.testDataDigest,
          fingerprint: before.fingerprint,
        }}
      />
    </>
  );
}

export function ExampleCases({ cases }: { cases: AgentVerifyDriverArguments['cases'] }) {
  return (
    <ol aria-label="边界用例" className="grid min-w-0 gap-4 text-sm">
      {cases.map((row, index) => (
        <li key={index} className="grid min-w-0 gap-2">
          第 {index + 1} 组输入
          <TextBlock text={row.input || '（空输入）'} />
          期望输出
          <TextBlock text={row.expected || '（空输出）'} />
        </li>
      ))}
    </ol>
  );
}
