import type { Category } from "../types";
export const categories: Record<Category, string> = {
  CRYSTAL: "晶石",
  DIAMOND: "鑽石",
  GEMSTONE: "寶石",
  OTHER: "其他",
};
export const statuses: Record<string, string> = {
  DRAFT: "草稿",
  SUBMITTED: "已提交",
  APPROVED: "已批准",
  REJECTED: "已拒絕",
  CANCELLED: "已取消",
  CLOSED: "已結束",
};
