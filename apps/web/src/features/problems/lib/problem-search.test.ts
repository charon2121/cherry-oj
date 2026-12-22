import { expect, test } from 'vitest';

import { adminProblemSearchSchema } from './admin-problem-search';
import { problemCatalogSearchSchema } from './problem-catalog-search';

test('题库和管理端列表可从链接恢复 100 个 Unicode 码点的关键词，超出时不截断查询', () => {
  const q = '𠀀'.repeat(100);
  for (const schema of [problemCatalogSearchSchema, adminProblemSearchSchema]) {
    expect(schema.parse({ q }).q).toBe(q);
    expect(schema.parse({ q: q + '和' }).q).toBe(schema.parse({}).q);
  }
});
