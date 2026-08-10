import { App, normalizePath, Notice, TFolder } from "obsidian";
import { upsertYamlField } from "./writer";

export interface NameRename {
  from: string;
  to: string;
}

/** 去掉开头的序号前缀，如 `01 交易投研` → `交易投研` */
export function stripLeadingIndex(name: string): string {
  return name.replace(/^\d+\s+/, "").trim() || name.trim();
}

export function formatIndexedName(index: number, baseName: string, digits = 2): string {
  const base = stripLeadingIndex(baseName);
  return `${String(index).padStart(digits, "0")} ${base}`;
}

/** 大类：0、1、2、3…（不补零） */
export function formatMajorName(index: number, baseName: string): string {
  return `${index} ${stripLeadingIndex(baseName)}`;
}

/** 子类：01、02、03… */
export function formatMinorName(index: number, baseName: string): string {
  return `${String(index + 1).padStart(2, "0")} ${stripLeadingIndex(baseName)}`;
}

/** 在分类树中重排大类（返回新对象，保持插入顺序） */
export function moveMajor(tree: Record<string, string[]>, major: string, direction: -1 | 1): Record<string, string[]> {
  const keys = Object.keys(tree);
  const index = keys.indexOf(major);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= keys.length) return tree;

  const nextKeys = [...keys];
  [nextKeys[index], nextKeys[target]] = [nextKeys[target], nextKeys[index]];

  const next: Record<string, string[]> = {};
  for (const key of nextKeys) {
    next[key] = [...tree[key]];
  }
  return next;
}

/** 在某个大类下重排子类 */
export function moveMinor(
  tree: Record<string, string[]>,
  major: string,
  minor: string,
  direction: -1 | 1
): boolean {
  const minors = tree[major];
  if (!minors) return false;
  const index = minors.indexOf(minor);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= minors.length) return false;
  [minors[index], minors[target]] = [minors[target], minors[index]];
  return true;
}

/** 按当前顺序给大类重编号（00、01、02…），并生成改名映射 */
export function renumberMajors(tree: Record<string, string[]>): {
  tree: Record<string, string[]>;
  renames: NameRename[];
} {
  const renames: NameRename[] = [];
  const next: Record<string, string[]> = {};
  const keys = Object.keys(tree);

  keys.forEach((oldName, index) => {
    const newName = formatMajorName(index, oldName);
    next[newName] = [...tree[oldName]];
    if (oldName !== newName) renames.push({ from: oldName, to: newName });
  });

  return { tree: next, renames };
}

/** 按当前顺序给某个大类下的子类重编号（01、02、03…） */
export function renumberMinors(
  tree: Record<string, string[]>,
  major: string
): { tree: Record<string, string[]>; renames: NameRename[] } {
  const minors = tree[major];
  if (!minors) return { tree, renames: [] };

  const renames: NameRename[] = [];
  const nextMinors = minors.map((oldName, index) => {
    const newName = formatMinorName(index, oldName);
    if (oldName !== newName) renames.push({ from: oldName, to: newName });
    return newName;
  });

  const next: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(tree)) {
    next[key] = key === major ? nextMinors : [...value];
  }
  return { tree: next, renames };
}

export function renameMajorInTree(
  tree: Record<string, string[]>,
  oldName: string,
  newName: string
): Record<string, string[]> | null {
  if (!tree[oldName] || oldName === newName) return null;
  if (tree[newName]) return null;

  const next: Record<string, string[]> = {};
  for (const [major, minors] of Object.entries(tree)) {
    if (major === oldName) next[newName] = [...minors];
    else next[major] = [...minors];
  }
  return next;
}

export function renameMinorInTree(
  tree: Record<string, string[]>,
  major: string,
  oldName: string,
  newName: string
): boolean {
  const minors = tree[major];
  if (!minors) return false;
  if (!minors.includes(oldName) || oldName === newName) return false;
  if (minors.includes(newName)) return false;
  tree[major] = minors.map((item) => (item === oldName ? newName : item));
  return true;
}

export class CategoryVaultOps {
  constructor(private readonly app: App) {}

  async renameMajor(syncFolder: string, oldMajor: string, newMajor: string): Promise<number> {
    await this.renameFoldersTwoPhase(syncFolder, [{ from: oldMajor, to: newMajor }], null);
    return this.applyMajorMap(syncFolder, { [oldMajor]: newMajor });
  }

  async renameMinor(
    syncFolder: string,
    major: string,
    oldMinor: string,
    newMinor: string
  ): Promise<number> {
    await this.renameFoldersTwoPhase(syncFolder, [{ from: oldMinor, to: newMinor }], major);
    return this.applyMinorMap(syncFolder, major, { [oldMinor]: newMinor });
  }

  /** 大类重排+重编号后，搬文件夹并更新 YAML */
  async applyMajorRenumber(syncFolder: string, renames: NameRename[]): Promise<number> {
    if (renames.length === 0) return 0;
    await this.renameFoldersTwoPhase(syncFolder, renames, null);
    const map = Object.fromEntries(renames.map((item) => [item.from, item.to]));
    // 同时支持「去序号后的基名」匹配旧 YAML
    for (const item of renames) {
      map[stripLeadingIndex(item.from)] = item.to;
    }
    return this.applyMajorMap(syncFolder, map);
  }

  async applyMinorRenumber(syncFolder: string, major: string, renames: NameRename[]): Promise<number> {
    if (renames.length === 0) return 0;
    await this.renameFoldersTwoPhase(syncFolder, renames, major);
    const map = Object.fromEntries(renames.map((item) => [item.from, item.to]));
    for (const item of renames) {
      map[stripLeadingIndex(item.from)] = item.to;
    }
    return this.applyMinorMap(syncFolder, major, map);
  }

  /**
   * 两阶段改名，避免 01↔02 互换时目标已存在。
   * parentMajor 为 null 时改的是大类文件夹；否则改 major 下的子类文件夹。
   */
  private async renameFoldersTwoPhase(
    syncFolder: string,
    renames: NameRename[],
    parentMajor: string | null
  ): Promise<number> {
    const effective = renames.filter((item) => item.from !== item.to);
    if (effective.length === 0) return 0;

    const parent = parentMajor ? join(syncFolder, parentMajor) : syncFolder;
    const temps = effective.map((item, index) => ({
      from: item.from,
      temp: `__wrs_tmp_${Date.now()}_${index}`,
      to: item.to
    }));

    let changed = 0;
    for (const item of temps) {
      const ok = await this.renameFolderResolved(parent, item.from, item.temp);
      if (ok) changed += 1;
    }

    for (const item of temps) {
      await this.renameFolderResolved(parent, item.temp, item.to);
    }
    return changed;
  }

  /** 按精确名或去掉序号后的基名查找并改名；优先用 adapter，避免 vault 缓存导致找不到文件夹 */
  private async renameFolderResolved(parent: string, fromName: string, toName: string): Promise<boolean> {
    const parentPath = normalizePath(parent);
    const toPath = normalizePath(join(parentPath, toName));

    const resolvedFrom = await this.resolveChildFolder(parentPath, fromName);
    if (!resolvedFrom) {
      console.warn("[WeChat Reading Structured] 未找到文件夹", parentPath, fromName);
      return false;
    }
    if (normalizePath(resolvedFrom) === toPath) return false;

    if (await this.app.vault.adapter.exists(toPath)) {
      // 目标已存在且就是我们要的基名时跳过
      if (stripLeadingIndex(fromName) === stripLeadingIndex(toName)) return false;
      throw new Error(`目标文件夹已存在：${toPath}`);
    }

    const abstract = this.app.vault.getAbstractFileByPath(resolvedFrom);
    if (abstract instanceof TFolder) {
      await this.app.fileManager.renameFile(abstract, toPath);
    } else {
      await this.app.vault.adapter.rename(resolvedFrom, toPath);
    }
    return true;
  }

  private async resolveChildFolder(parentPath: string, wantedName: string): Promise<string | null> {
    const exact = normalizePath(join(parentPath, wantedName));
    if (await this.app.vault.adapter.exists(exact)) return exact;

    const wantedBase = stripLeadingIndex(wantedName);
    try {
      const listed = await this.app.vault.adapter.list(parentPath);
      for (const folderPath of listed.folders ?? []) {
        const name = folderPath.split("/").pop() || "";
        if (stripLeadingIndex(name) === wantedBase) {
          return normalizePath(folderPath);
        }
      }
    } catch (error) {
      console.warn("[WeChat Reading Structured] 列举文件夹失败", parentPath, error);
    }
    return null;
  }

  private async applyMajorMap(syncFolder: string, majorMap: Record<string, string>): Promise<number> {
    return this.rewriteNotes(syncFolder, (major, minor) => {
      if (!major) return null;
      const nextMajor = majorMap[major] || majorMap[stripLeadingIndex(major)];
      if (!nextMajor) return null;
      return { major: nextMajor, minor };
    });
  }

  private async applyMinorMap(
    syncFolder: string,
    major: string,
    minorMap: Record<string, string>
  ): Promise<number> {
    return this.rewriteNotes(syncFolder, (noteMajor, noteMinor) => {
      if (!noteMajor || !noteMinor) return null;
      if (noteMajor !== major && stripLeadingIndex(noteMajor) !== stripLeadingIndex(major)) return null;
      const nextMinor = minorMap[noteMinor] || minorMap[stripLeadingIndex(noteMinor)];
      if (!nextMinor) return null;
      return { major: noteMajor === major ? major : major, minor: nextMinor };
    });
  }

  private async rewriteNotes(
    syncFolder: string,
    mapFn: (
      major: string | undefined,
      minor: string | undefined
    ) => { major?: string; minor?: string } | null
  ): Promise<number> {
    const root = normalizePath(syncFolder);
    const files = this.app.vault.getFiles().filter(
      (file) =>
        file.extension === "md" &&
        (file.path === root || file.path.startsWith(`${root}/`)) &&
        !file.basename.startsWith("_")
    );

    let updated = 0;
    for (const file of files) {
      const content = await this.app.vault.read(file);
      const major = pickYaml(content, "大类");
      const minor = pickYaml(content, "子类");
      const mapped = mapFn(major, minor);
      if (!mapped) continue;

      let next = content;
      if (mapped.major) next = upsertYamlField(next, "大类", `"${mapped.major}"`);
      if (mapped.minor) next = upsertYamlField(next, "子类", `"${mapped.minor}"`);
      if (next !== content) {
        await this.app.vault.modify(file, next);
        updated += 1;
      }
    }
    return updated;
  }

  /** 按当前分类树顺序，一次性重编号并同步全部文件夹/笔记 YAML */
  async applyCategoryTreeToFolders(
    syncFolder: string,
    tree: Record<string, string[]>
  ): Promise<{ tree: Record<string, string[]>; folderChanges: number; notesUpdated: number }> {
    let current = tree;
    let folderChanges = 0;
    let notesUpdated = 0;

    const majorResult = renumberMajors(current);
    if (majorResult.renames.length > 0) {
      folderChanges += await this.renameFoldersTwoPhase(syncFolder, majorResult.renames, null);
      notesUpdated += await this.applyMajorMap(
        syncFolder,
        Object.fromEntries(majorResult.renames.map((item) => [item.from, item.to]))
      );
    }
    current = majorResult.tree;

    for (const major of Object.keys(current)) {
      const minorResult = renumberMinors(current, major);
      if (minorResult.renames.length > 0) {
        folderChanges += await this.renameFoldersTwoPhase(syncFolder, minorResult.renames, major);
        notesUpdated += await this.applyMinorMap(
          syncFolder,
          major,
          Object.fromEntries(minorResult.renames.map((item) => [item.from, item.to]))
        );
      }
      current = minorResult.tree;
    }

    return { tree: current, folderChanges, notesUpdated };
  }
}

function join(...parts: string[]): string {
  return parts
    .map((part) => part.replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
}

function pickYaml(content: string, key: string): string | undefined {
  const match = /^---\n([\s\S]*?)\n---/.exec(content);
  if (!match) return undefined;
  const m = new RegExp(`^${key}:\\s*"?([^"\\n]*)"?\\s*$`, "m").exec(match[1]);
  return m?.[1]?.trim() || undefined;
}

export function notifyRenameError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[WeChat Reading Structured] 分类重命名失败", error);
  new Notice(`结构化同步：分类重命名失败，${message}`);
}
