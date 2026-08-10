import { DEFAULT_SYNC_FOLDER } from "./constants";
import { cloneCategoryTree, DEFAULT_CATEGORY_TREE } from "./categories";

export interface StructuredPluginSettings {
  apiKey: string;
  syncFolder: string;
  onlySyncStartedBooks: boolean;
  onlySyncBooksWithNotes: boolean;
  /** 跳过「笔记已锁定」的书，不覆盖本地内容 */
  skipLockedNotes: boolean;
  /** 用户可编辑的分类树：大类 -> 子类列表 */
  categoryTree: Record<string, string[]>;
  unreadThreshold: number;
  finishedThreshold: number;
  dateFormat: string;
}

export const DEFAULT_SETTINGS: StructuredPluginSettings = {
  apiKey: "",
  syncFolder: DEFAULT_SYNC_FOLDER,
  onlySyncStartedBooks: true,
  onlySyncBooksWithNotes: false,
  skipLockedNotes: true,
  categoryTree: cloneCategoryTree(DEFAULT_CATEGORY_TREE),
  unreadThreshold: 2,
  finishedThreshold: 95,
  dateFormat: "YYYY-MM-DD HH:mm"
};
