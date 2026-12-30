import { Button, Disclosure } from '@heroui/react';
import { z } from 'zod';

import type { AgentSetLanguagesArguments } from '@/generated/api';
import { languageIdPattern } from '@/generated/states';

import { DataVersions, TextBlock } from './operation-fields';

const languagesSpec = z.strictObject({
  problemId: z.uuid(),
  languages: z
    .array(
      z.strictObject({
        languageId: z.string().regex(languageIdPattern),
        starterCode: z.string(),
        judgeTemplate: z.string().min(1).nullable(),
      }),
    )
    .min(1)
    .max(32),
}) satisfies z.ZodType<AgentSetLanguagesArguments>;

const beforeSpec = z.strictObject({
  rowVersion: z.number().int().nonnegative(),
  languageDigest: z.string().regex(/^[0-9a-f]{64}$/),
});

export function languageReview(problemId: string | null, args: unknown, baseline: unknown) {
  const request = languagesSpec.safeParse(args).data;
  const before = beforeSpec.safeParse(baseline).data;
  if (!before || !request || request.problemId !== problemId) return;
  const ids = new Set(request.languages.map((l) => l.languageId));
  if (ids.size !== request.languages.length) return;
  return { ...request, ...before };
}

export function LanguageReview({
  review,
}: {
  review: NonNullable<ReturnType<typeof languageReview>>;
}) {
  return (
    <div className="grid min-w-0 gap-2">
      {review.languages.map((row) => (
        <Disclosure key={row.languageId} className="min-w-0">
          <Disclosure.Heading>
            <Button slot="trigger" variant="secondary" className="w-full justify-between">
              <span className="truncate">
                {row.languageId} · {row.judgeTemplate ? '初始代码和驱动' : '初始代码'}
              </span>
              <Disclosure.Indicator />
            </Button>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="grid min-w-0 gap-2 py-3 text-sm">
              初始代码
              <TextBlock text={row.starterCode || '空白'} />
              {row.judgeTemplate && (
                <>
                  评测驱动
                  <TextBlock text={row.judgeTemplate} />
                </>
              )}
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      ))}
      <DataVersions
        values={{
          problemId: review.problemId,
          rowVersion: review.rowVersion,
          languageDigest: review.languageDigest,
        }}
      />
    </div>
  );
}
