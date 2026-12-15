import { createContext } from 'react';

// 宽屏把题库返回、同批换题和专注模式放入站点顶栏，窄屏留在题目与代码切换栏。
export const ProblemHeaderTarget = createContext<HTMLDivElement | null>(null);
