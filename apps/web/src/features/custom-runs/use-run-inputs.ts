import { useState } from 'react';

import type { ProblemDetail } from '@/generated/api';

import { CUSTOM, type RunScope } from './run-plan';

// 一道题共用测试输入。账号或题目变化时由工作区释放，语言切换只重建代码和运行结果。
export function useRunInputs(problem: ProblemDetail) {
  const [custom, setCustom] = useState('');
  const [caseKey, setCaseKey] = useState(() =>
    problem.samples[0] ? 'sample-' + problem.samples[0].ordinal : CUSTOM,
  );
  const [scope, setScope] = useState<RunScope>('all');
  return { custom, setCustom, caseKey, setCaseKey, scope, setScope };
}
