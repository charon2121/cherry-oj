import { createContext, useContext } from 'react';

// 编辑和重试共用页面打开时的账号。缺失上下文时空值会被网关拒绝。
export const AdminIdContext = createContext('');

export function useAdminId() {
  return useContext(AdminIdContext);
}
