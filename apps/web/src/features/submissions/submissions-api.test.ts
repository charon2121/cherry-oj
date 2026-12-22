import { expect, it } from 'vitest';

import { executionLimits } from '@/generated/execution-limits';

import { submissionSchema } from './submissions-api';

it('counts supplementary characters once in formal diagnostics', () => {
  const parse = (message: string) =>
    submissionSchema.safeParse({
      id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
      problemId: 'c45de41b-2426-497f-940f-82b2b924333c',
      problemTitle: 'A+B',
      languageId: 'cpp',
      status: 'DONE',
      verdict: 'CE',
      createdAt: '2026-03-03T08:00:00Z',
      message,
    });
  const limit = '🌸'.repeat(executionLimits.messageCodePoints);
  expect(parse(limit).data?.message).toBe(limit);
  expect(parse(limit + 'x').success).toBe(false);
  expect(parse('\ud800').success).toBe(false);
});
