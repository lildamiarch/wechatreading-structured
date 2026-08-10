import { normalizePath, TFile, Vault, FileManager } from "obsidian";
import { joinVaultPath, normalizeVaultPath } from "./utils";

export interface WriteResult {
  path: string;
  changed: boolean;
  created: boolean;
}

export class MarkdownWriter {
  constructor(
    private readonly vault: Vault,
    private readonly fileManager: FileManager
  ) {}

  async ensureFolder(path: string): Promise<void> {
    const normalized = normalizePath(path);
    if (!normalized || normalized === "/") return;
    const parts = normalized.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.vault.adapter.exists(current))) {
        await this.vault.createFolder(current);
      }
    }
  }

  async writeMarkdown(folder: string, fileName: string, content: string): Promise<WriteResult> {
    const path = joinVaultPath(folder, fileName);
    await this.ensureFolder(getParentPath(path));
    const existingFile = this.vault.getAbstractFileByPath(path);
    const oldContent = existingFile instanceof TFile ? await this.vault.read(existingFile) : "";
    const changed = oldContent !== content;

    if (!changed) {
      return { path, changed: false, created: !(existingFile instanceof TFile) };
    }

    if (existingFile instanceof TFile) {
      await this.vault.modify(existingFile, content);
      return { path, changed: true, created: false };
    }

    await this.vault.create(path, content);
    return { path, changed: true, created: true };
  }

  /** 在同步目录中按 bookId（或书名）查找已有笔记 */
  async findBookNote(
    syncFolder: string,
    bookId: string,
    title: string
  ): Promise<{ file: TFile; content: string } | null> {
    const normalized = normalizeVaultPath(syncFolder);
    const files = this.vault.getFiles().filter(
      (file) => file.extension === "md" && (file.path === normalized || file.path.startsWith(`${normalized}/`))
    );

    for (const file of files) {
      const content = await this.vault.read(file);
      const meta = parseNoteMeta(content);
      if (meta.bookId && meta.bookId === bookId) {
        return { file, content };
      }
    }

    const safeTitle = title.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
    for (const file of files) {
      if (file.basename === safeTitle || file.basename.includes(safeTitle) || safeTitle.includes(file.basename)) {
        return { file, content: await this.vault.read(file) };
      }
    }

    return null;
  }

  async trashFile(file: TFile): Promise<void> {
    await this.fileManager.trashFile(file);
  }

  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    const normalized = normalizeVaultPath(path);
    await this.ensureFolder(getParentPath(normalized));
    await this.vault.adapter.writeBinary(normalized, data);
  }

  /**
   * 清空同步目录中「未保护」的书籍笔记。
   * 已锁定（笔记已锁定）或已确认分类（分类已确认）的笔记会保留，不被删除。
   */
  async clearUnprotectedBookNotes(folder: string): Promise<{ removed: number; preserved: number }> {
    const normalized = normalizeVaultPath(folder);
    if (!normalized) return { removed: 0, preserved: 0 };

    const files = this.vault.getFiles().filter(
      (file) =>
        file.extension === "md" &&
        (file.path === normalized || file.path.startsWith(`${normalized}/`)) &&
        !file.path.includes("/assets/")
    );

    let removed = 0;
    let preserved = 0;

    for (const file of files) {
      // 分类占位等保留目录结构的文件不删
      if (file.basename.startsWith("_")) {
        preserved += 1;
        continue;
      }

      const content = await this.vault.read(file);
      const meta = parseNoteMeta(content);
      if (meta.noteLocked || meta.categoryConfirmed) {
        preserved += 1;
        continue;
      }

      await this.trashFile(file);
      removed += 1;
    }

    return { removed, preserved };
  }

  /** @deprecated 全量硬清空会破坏已确认/已锁定笔记；请用 clearUnprotectedBookNotes */
  async clearFolder(folder: string): Promise<number> {
    const result = await this.clearUnprotectedBookNotes(folder);
    return result.removed;
  }
}

function getParentPath(path: string): string {
  const normalized = normalizeVaultPath(path);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? "" : normalized.slice(0, index);
}

export interface NoteMeta {
  bookId?: string;
  major?: string;
  minor?: string;
  categoryConfirmed: boolean;
  noteLocked: boolean;
}

export function parseNoteMeta(content: string): NoteMeta {
  const match = /^---\n([\s\S]*?)\n---/.exec(content);
  if (!match) return { categoryConfirmed: false, noteLocked: false };
  const yaml = match[1];
  const pick = (key: string): string | undefined => {
    const m = new RegExp(`^${key}:\\s*"?([^"\\n]*)"?\\s*$`, "m").exec(yaml);
    return m?.[1]?.trim() || undefined;
  };
  const isTrue = (raw?: string) => {
    const v = (raw || "").toLowerCase();
    return v === "true" || v === "yes" || v === "1";
  };
  const status = pick("笔记状态");
  return {
    bookId: pick("bookId"),
    major: pick("大类"),
    minor: pick("子类"),
    categoryConfirmed: isTrue(pick("分类已确认")),
    noteLocked: isTrue(pick("笔记已锁定")) || status === "完整"
  };
}

export function upsertYamlField(content: string, key: string, value: string): string {
  if (!/^---\n[\s\S]*?\n---/.test(content)) {
    return `---\n${key}: ${value}\n---\n\n${content}`;
  }
  const pattern = new RegExp(`^(${key}:\\s*).*$`, "m");
  if (pattern.test(content)) {
    return content.replace(pattern, `$1${value}`);
  }
  return content.replace(/^---\n/, `---\n${key}: ${value}\n`);
}
