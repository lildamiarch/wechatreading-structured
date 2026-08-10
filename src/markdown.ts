import { BookCategory, categoryFolderPath, resolveBookCategory } from "./categories";
import { StructuredPluginSettings } from "./settings";
import { BookSyncData, ChapterInfo, NormalizedNote } from "./types";
import {
  escapeYamlString,
  formatDate,
  formatReadingStatus,
  getBookTitle,
  resolveChapterPlacement,
  toBlockQuote
} from "./utils";

type Row = {
  highlightText: string;
  noteText: string;
  sortKey: string;
};

type SectionBucket = {
  parentChapter: string;
  sectionChapter: string;
  order: number;
  rows: Row[];
};

export interface RenderBookOptions {
  category: BookCategory;
  categoryConfirmed: boolean;
  noteLocked?: boolean;
}

export function renderBookNote(
  data: BookSyncData,
  settings: StructuredPluginSettings,
  syncTime: Date,
  options: RenderBookOptions
): string {
  const progress = data.progress?.book?.progress ?? data.notebook?.readingProgress;
  const highlightCount = data.bookmarks.length;
  const noteCount = data.reviews.filter((review) => review.review?.content?.trim()).length;
  const coverEmbed = data.coverPath ? `![[${data.coverPath}|180]]` : "";
  const title = getBookTitle(data.book);
  const resolved = options.category;

  const lines: string[] = [
    "---",
    `书名: "${escapeYamlString(title)}"`,
    `作者: "${escapeYamlString(data.book.author || "未知作者")}"`,
    `bookId: "${escapeYamlString(data.book.bookId)}"`,
    `微信分类: "${escapeYamlString(data.book.category || "")}"`,
    `大类: "${escapeYamlString(resolved.major)}"`,
    `子类: "${escapeYamlString(resolved.minor)}"`,
    `分类已确认: ${options.categoryConfirmed ? "true" : "false"}`,
    `笔记已锁定: ${options.noteLocked ? "true" : "false"}`,
    `封面: "${escapeYamlString(coverEmbed)}"`,
    `阅读进度: "${escapeYamlString(formatReadingStatus(progress, settings.unreadThreshold, settings.finishedThreshold))}"`,
    `划线数量: ${highlightCount}`,
    `想法数量: ${noteCount}`,
    `最后同步: "${formatDate(syncTime, settings.dateFormat)}"`,
    "---",
    ""
  ];

  if (coverEmbed) {
    lines.push(coverEmbed, "");
  }

  lines.push("## 📌 书摘与想法", "", renderStructuredHighlights(data.notes, data));

  return lines.join("\n").trimEnd() + "\n";
}

export function defaultCategoryForBook(data: BookSyncData): BookCategory {
  return resolveBookCategory(getBookTitle(data.book), data.book.category);
}

export function bookFileRelativePath(category: BookCategory, title: string): string {
  return `${categoryFolderPath(category)}/${sanitizeTitleFile(title)}.md`;
}

function sanitizeTitleFile(title: string): string {
  return title
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "未命名书籍";
}

export function renderStructuredHighlights(notes: NormalizedNote[], data?: BookSyncData): string {
  if (notes.length === 0) {
    return "> 暂无可导出的划线或想法。\n";
  }

  const chapters = data?.chapters ?? [];
  const outline = buildOutlineOrder(chapters);
  const buckets = new Map<string, SectionBucket>();

  const ensureBucket = (parentChapter: string, sectionChapter: string, order: number): SectionBucket => {
    const key = bucketKey(parentChapter, sectionChapter);
    const existing = buckets.get(key);
    if (existing) return existing;
    const created: SectionBucket = { parentChapter, sectionChapter, order, rows: [] };
    buckets.set(key, created);
    return created;
  };

  for (const item of outline) {
    ensureBucket(item.parentChapter, item.sectionChapter, item.order);
  }

  for (const note of notes) {
    const placement =
      note.parentChapter && note.sectionChapter
        ? { parentChapter: note.parentChapter, sectionChapter: note.sectionChapter }
        : resolveChapterPlacement(chapters, note.chapterUid, note.chapter);

    const outlineItem = outline.find((item) => item.chapterUid === note.chapterUid);
    const parentChapter = outlineItem?.parentChapter ?? placement.parentChapter;
    const sectionChapter = outlineItem?.sectionChapter ?? placement.sectionChapter;
    const order = outlineItem?.order ?? (note.chapterUid ?? 999999);

    const bucket = ensureBucket(parentChapter, sectionChapter, order);
    bucket.rows.push({
      highlightText: (note.text || "").trim(),
      noteText: (note.note || "").trim(),
      sortKey: note.sortKey
    });
  }

  const sections = Array.from(buckets.values())
    .filter((bucket) => bucket.rows.some((row) => row.highlightText || row.noteText))
    .sort((a, b) => a.order - b.order || a.parentChapter.localeCompare(b.parentChapter, "zh-Hans-CN"));

  for (const section of sections) {
    section.rows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  }

  const lines: string[] = [];
  let lastParent = "";

  for (let i = 0; i < sections.length; i += 1) {
    const section = sections[i];

    if (section.parentChapter !== lastParent) {
      lines.push(`## ${section.parentChapter}`, "");
      lastParent = section.parentChapter;
    }

    lines.push(`### ${section.sectionChapter}`, "");

    let index = 1;
    for (const row of section.rows) {
      if (!row.highlightText && !row.noteText) continue;
      lines.push(`${index}.`);
      if (row.highlightText) {
        lines.push(toBlockQuote(row.highlightText));
      }
      if (row.noteText) {
        lines.push("");
        lines.push(`想法：${row.noteText}`);
      }
      lines.push("");
      index += 1;
    }

    if (i < sections.length - 1) {
      lines.push("---", "");
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}

function bucketKey(parentChapter: string, sectionChapter: string): string {
  return `${parentChapter}\u0000${sectionChapter}`;
}

function buildOutlineOrder(
  chapters: ChapterInfo[]
): Array<{ chapterUid?: number; parentChapter: string; sectionChapter: string; order: number }> {
  const sorted = chapters
    .slice()
    .sort((a, b) => (a.chapterIdx ?? a.chapterUid ?? 0) - (b.chapterIdx ?? b.chapterUid ?? 0));

  const result: Array<{ chapterUid?: number; parentChapter: string; sectionChapter: string; order: number }> = [];
  let currentParent = "未识别章节";
  let order = 0;
  const hasLevel = sorted.some((chapter) => typeof chapter.level === "number");

  for (const chapter of sorted) {
    const title = chapter.title?.trim() || "未命名";
    const level = hasLevel ? (chapter.level ?? 1) : 1;

    if (!hasLevel) {
      result.push({
        chapterUid: chapter.chapterUid,
        parentChapter: title,
        sectionChapter: title,
        order: order++
      });
      continue;
    }

    if (level <= 1) {
      currentParent = title;
      result.push({
        chapterUid: chapter.chapterUid,
        parentChapter: currentParent,
        sectionChapter: title,
        order: order++
      });
    } else {
      result.push({
        chapterUid: chapter.chapterUid,
        parentChapter: currentParent,
        sectionChapter: title,
        order: order++
      });
    }
  }

  return result;
}
