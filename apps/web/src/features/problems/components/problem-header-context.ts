import { createContext } from 'react';

// 在站点顶栏接入当前题目的导航与操作，避免窄屏重复显示题名和返回入口。
export const ProblemHeaderTarget = createContext<HTMLDivElement | null>(null);
