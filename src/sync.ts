import { FileManager, Notice, Vault } from "obsidian";
import { WeChatReadingApiClient, WeChatReadingApiError } from "./api";
import { AssetManager } from "./assets";
import { BookCategory, listAllCategoryFolders, resolveBookCategory, resolveCategoryInTree } from "./categories";
import { bookFileRelativePath, renderBookNote } from "./markdown";
import { StructuredPluginSettings } from "./settings";
import { BookSyncData, ChapterInfo, NotebookBook, ProgressResponse, WeChatReadingBook } from "./types";
import {
  getBookTitle,
  isApiKeyProbablyValid,
  normalizeNotes,
  normalizeProgress
} from "./utils";
import { MarkdownWriter, parseNoteMeta } from "./writer";

function mergeChapters(toc: ChapterInfo[], fromBookmarks: ChapterInfo[]): ChapterInfo[] {
  if (toc.length === 0) return fromBookmarks;
  const byUid = new Map<number, ChapterInfo>();
  for (const chapter of toc) {
    if (chapter.chapterUid === undefined) continue;
    byUid.set(chapter.chapterUid, { ...chapter });
  }
  for (const chapter of fromBookmarks) {
    if (chapter.chapterUid === undefined) continue;
    const existing = byUid.get(chapter.chapterUid);
    if (!existing) {
      byUid.set(chapter.chapterUid, { ...chapter });
      continue;
    }
    byUid.set(chapter.chapterUid, {
      ...existing,
      title: existing.title || chapter.title,
      chapterIdx: existing.chapterIdx ?? chapter.chapterIdx,
      level: existing.level ?? chapter.level
    });
  }
  return Array.from(byUid.values()).sort(
    (a, b) => (a.chapterIdx ?? a.chapterUid ?? 0) - (b.chapterIdx ?? b.chapterUid ?? 0)
  );
}

export class StructuredSyncService {
  private readonly writer: MarkdownWriter;
  private readonly assets: AssetManager;
  private isSyncing = false;

  constructor(
    private readonly vault: Vault,
    fileManager: FileManager,
    private readonly getSettings: () => StructuredPluginSettings
  ) {
    this.writer = new MarkdownWriter(vault, fileManager);
    this.assets = new AssetManager(this.writer);
  }

  async testConnection(): Promise<void> {
    const settings = this.getSettings();
    this.assertApiKey(settings);
    await new WeChatReadingApiClient(settings.apiKey).testConnection();
  }

  async syncAll(options: {
    forceRefresh?: boolean;
    clearBeforeSync?: boolean;
    silent?: boolean;
    onlyBookId?: string;
  } = {}): Promise<void> {
    if (this.isSyncing) {
      if (!options.silent) new Notice("结构化同步：已有任务进行中。");
      return;
    }

    this.isSyncing = true;
    const progressNotice = options.silent ? null : new Notice("结构化同步：准备中...", 0);

    try {
      const settings = this.getSettings();
      this.assertApiKey(settings);
      const client = new WeChatReadingApiClient(settings.apiKey);
      const syncTime = new Date();

      this.updateProgress(progressNotice, "结构化同步：读取书架...");
      const [shelf, notebooks] = await Promise.all([client.getShelf(), client.getAllNotebooks()]);
      const notebookByBookId = new Map(notebooks.map((item) => [item.bookId, item]));

      let books = shelf.books ?? [];
      if (options.onlyBookId) {
        books = books.filter((book) => book.bookId === options.onlyBookId);
        if (books.length === 0) {
          throw new WeChatReadingApiError("书架中未找到当前书籍，请确认该书仍在微信读书书架。");
        }
      }
      if (settings.onlySyncBooksWithNotes) {
        books = books.filter((book) => {
          const notebook = notebookByBookId.get(book.bookId);
          return (notebook?.noteCount ?? 0) > 0 || (notebook?.reviewCount ?? 0) > 0;
        });
      }

      const bookData: BookSyncData[] = [];
      let failedBooks = 0;
      let skippedByProgress = 0;
      let skippedLocked = 0;

      for (const [index, book] of books.entries()) {
        this.updateProgress(progressNotice, `结构化同步：拉取 ${index + 1}/${books.length}《${book.title || book.bookId}》`);
        try {
          let progress: ProgressResponse | undefined;
          try {
            progress = await client.getProgress(book.bookId);
          } catch {
            progress = undefined;
          }

          if (
            !options.onlyBookId &&
            settings.onlySyncStartedBooks &&
            (normalizeProgress(progress?.book?.progress) ?? 0) <= 0
          ) {
            skippedByProgress += 1;
            continue;
          }

          const data = await this.loadBookData(client, book, notebookByBookId.get(book.bookId), progress);
          bookData.push(data);
        } catch (error) {
          failedBooks += 1;
          console.error("[WeChat Reading Structured] 单本书失败", book, error);
        }
      }

      let preservedOnClear = 0;
      let removedOnClear = 0;
      if (options.clearBeforeSync) {
        if (failedBooks > 0 && bookData.length === 0) {
          throw new WeChatReadingApiError("远端数据拉取失败，未清空本地目录。");
        }
        this.updateProgress(progressNotice, "结构化同步：清理未确认/未锁定笔记...");
        const clearResult = await this.writer.clearUnprotectedBookNotes(settings.syncFolder);
        preservedOnClear = clearResult.preserved;
        removedOnClear = clearResult.removed;
      }

      // 预建全部 A++ 分类目录（含暂无书籍的 05 自然审美），并放占位文件避免空目录不可见
      this.updateProgress(progressNotice, "结构化同步：准备分类目录...");
      for (const folder of listAllCategoryFolders(settings.categoryTree)) {
        const fullFolder = `${settings.syncFolder}/${folder}`;
        await this.writer.ensureFolder(fullFolder);
        const keepPath = `${folder}/_分类占位.md`;
        const keepAbs = `${settings.syncFolder}/${keepPath}`.replace(/\\/g, "/");
        if (!(await this.vault.adapter.exists(keepAbs))) {
          await this.writer.writeMarkdown(
            settings.syncFolder,
            keepPath,
            [
              "---",
              "type: category-placeholder",
              "---",
              "",
              `# ${folder}`,
              "",
              "此文件用于保留分类目录。当有书籍落入该分类后，可删除本占位文件。",
              ""
            ].join("\n")
          );
        }
      }

      let changedBooks = 0;
      let createdBooks = 0;

      for (const [index, data] of bookData.entries()) {
        this.updateProgress(
          progressNotice,
          `结构化同步：写入 ${index + 1}/${bookData.length}《${data.book.title || data.book.bookId}》`
        );

        const title = getBookTitle(data.book);
        // 清空后也要查找：已锁定 / 已确认分类的笔记会被保留
        const existing = await this.writer.findBookNote(settings.syncFolder, data.book.bookId, title);
        const existingMeta = existing ? parseNoteMeta(existing.content) : null;

        // 内容已锁定：任何同步（含清空重建、单本）都整篇跳过
        if (settings.skipLockedNotes && existingMeta?.noteLocked) {
          skippedLocked += 1;
          continue;
        }

        data.coverPath = await this.assets.downloadCover(data.book, settings);

        const category = this.resolveCategoryForWrite(data, existingMeta);
        const categoryConfirmed = existingMeta?.categoryConfirmed ?? false;
        const noteLocked = existingMeta?.noteLocked ?? false;

        const content = renderBookNote(data, settings, syncTime, {
          category,
          categoryConfirmed,
          noteLocked
        });

        let relativePath = bookFileRelativePath(category, title);
        if (categoryConfirmed && existing?.file) {
          const prefix = `${settings.syncFolder.replace(/\/$/, "")}/`;
          if (existing.file.path.startsWith(prefix)) {
            relativePath = existing.file.path.slice(prefix.length);
          }
        }

        const result = await this.writer.writeMarkdown(settings.syncFolder, relativePath, content);

        // 仅当分类未确认、且目标路径变化时，清理旧文件，避免重复
        if (
          !categoryConfirmed &&
          existing?.file &&
          existing.file.path !== joinSyncPath(settings.syncFolder, relativePath)
        ) {
          await this.writer.trashFile(existing.file);
        }

        if (result.changed) changedBooks += 1;
        if (result.created) createdBooks += 1;
      }

      const summary = [
        `更新 ${changedBooks} 本，新增 ${createdBooks} 本`,
        skippedByProgress > 0 ? `未开始跳过 ${skippedByProgress} 本` : null,
        skippedLocked > 0 ? `锁定跳过 ${skippedLocked} 本` : null,
        options.clearBeforeSync
          ? `清理 ${removedOnClear} 本未保护笔记，保留 ${preservedOnClear} 个受保护文件`
          : null,
        failedBooks > 0 ? `${failedBooks} 本失败` : "无失败"
      ]
        .filter(Boolean)
        .join("；");

      this.updateProgress(progressNotice, `结构化同步：完成，${summary}`, 8000);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[WeChat Reading Structured] 同步失败", error);
      this.updateProgress(progressNotice, `结构化同步：失败，${message}`, 10000);
    } finally {
      this.isSyncing = false;
    }
  }

  async syncBookById(bookId: string): Promise<void> {
    await this.syncAll({ onlyBookId: bookId });
  }

  async resyncAll(): Promise<void> {
    await this.syncAll({ forceRefresh: true, clearBeforeSync: true });
  }

  private resolveCategoryForWrite(
    data: BookSyncData,
    existingMeta: { major?: string; minor?: string; categoryConfirmed: boolean } | null
  ): BookCategory {
    // 已确认分类：任何同步都不改大类/子类（即使不在当前分类树里也保留）
    if (existingMeta?.categoryConfirmed && existingMeta.major && existingMeta.minor) {
      return { major: existingMeta.major, minor: existingMeta.minor };
    }

    const mapped = resolveBookCategory(getBookTitle(data.book), data.book.category);
    return resolveCategoryInTree(mapped, this.getSettings().categoryTree);
  }

  private assertApiKey(settings: StructuredPluginSettings): void {
    if (!settings.apiKey.trim()) {
      throw new WeChatReadingApiError("微信读书 API Key 为空，请先在设置页填写。");
    }
    if (!isApiKeyProbablyValid(settings.apiKey)) {
      throw new WeChatReadingApiError("微信读书 API Key 格式看起来不正确，通常应以 wrk- 开头。");
    }
  }

  private async loadBookData(
    client: WeChatReadingApiClient,
    book: WeChatReadingBook,
    notebook?: NotebookBook,
    preloadedProgress?: ProgressResponse
  ): Promise<BookSyncData> {
    const [progressResult, bookmarkResult, reviewsResult, chapterInfoResult] = await Promise.allSettled([
      preloadedProgress ? Promise.resolve(preloadedProgress) : client.getProgress(book.bookId),
      client.getBookmarks(book.bookId),
      client.getAllMineReviews(book.bookId),
      client.getChapterInfo(book.bookId)
    ]);

    if (bookmarkResult.status === "rejected" && reviewsResult.status === "rejected") {
      throw bookmarkResult.reason;
    }

    const bookmarkChapters = bookmarkResult.status === "fulfilled" ? bookmarkResult.value.chapters ?? [] : [];
    const tocChapters = chapterInfoResult.status === "fulfilled" ? chapterInfoResult.value.chapters ?? [] : [];
    const chapters = mergeChapters(tocChapters, bookmarkChapters);

    const data: BookSyncData = {
      book,
      progress: progressResult.status === "fulfilled" ? progressResult.value : undefined,
      bookmarks: bookmarkResult.status === "fulfilled" ? bookmarkResult.value.updated ?? [] : [],
      reviews: reviewsResult.status === "fulfilled" ? reviewsResult.value ?? [] : [],
      chapters,
      notebook,
      notes: []
    };
    data.notes = normalizeNotes(data);
    return data;
  }

  private updateProgress(notice: Notice | null, message: string, timeout?: number): void {
    if (!notice) return;
    notice.setMessage(message);
    if (timeout !== undefined) {
      window.setTimeout(() => notice.hide(), timeout);
    }
  }
}

function joinSyncPath(syncFolder: string, relativePath: string): string {
  return `${syncFolder.replace(/\/$/, "")}/${relativePath}`.replace(/\\/g, "/");
}
