import { BookSyncData, ChapterInfo, ChapterPlacement, MineReview, NormalizedNote, WeChatReadingBook } from "./types";

export function isApiKeyProbablyValid(apiKey: string): boolean {
  return /^wrk-[A-Za-z0-9_-]+$/.test(apiKey.trim());
}

export function sanitizeFileName(input: string): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+$/, "");
  return cleaned || "未命名书籍";
}

export function ensureMarkdownFileName(fileName: string): string {
  const sanitized = sanitizeFileName(fileName);
  return sanitized.toLowerCase().endsWith(".md") ? sanitized : `${sanitized}.md`;
}

export function getMainCategory(category?: string): string {
  const raw = category?.split("-")[0]?.trim();
  return sanitizeFileName(raw || "未分类");
}

export function joinVaultPath(...parts: string[]): string {
  return normalizeVaultPath(parts.filter(Boolean).join("/"));
}

export function normalizeVaultPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\//, "")
    .replace(/\/$/, "");
}

export function normalizeProgress(progress?: number): number | undefined {
  if (typeof progress !== "number" || Number.isNaN(progress)) return undefined;
  return Math.max(0, Math.min(100, Math.round(progress)));
}

export function formatReadingStatus(progress?: number, unreadThreshold = 2, finishedThreshold = 95): string {
  const normalized = normalizeProgress(progress);
  if (normalized === undefined) return "未知";
  const safeUnread = Math.max(0, Math.min(100, unreadThreshold));
  const safeFinished = Math.max(safeUnread, Math.min(100, finishedThreshold));
  const status = normalized < safeUnread ? "未开始" : normalized > safeFinished ? "已读完" : "阅读中";
  return `${status}（${normalized}%）`;
}

export function formatDate(value?: number | Date | string, pattern = "YYYY-MM-DD HH:mm"): string {
  if (value === undefined || value === null || value === "") return "未知";
  const date = value instanceof Date
    ? value
    : typeof value === "number"
      ? new Date(value < 10_000_000_000 ? value * 1000 : value)
      : new Date(value);
  if (Number.isNaN(date.getTime())) return "未知";
  const pad = (n: number) => String(n).padStart(2, "0");
  return pattern
    .replace(/YYYY/g, String(date.getFullYear()))
    .replace(/MM/g, pad(date.getMonth() + 1))
    .replace(/DD/g, pad(date.getDate()))
    .replace(/HH/g, pad(date.getHours()))
    .replace(/mm/g, pad(date.getMinutes()))
    .replace(/ss/g, pad(date.getSeconds()));
}

export function escapeYamlString(value?: string | number): string {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function getChapterTitle(chapters: ChapterInfo[], chapterUid?: number): string {
  if (chapterUid === undefined) return "未识别";
  return chapters.find((chapter) => chapter.chapterUid === chapterUid)?.title || "未识别";
}

export function buildChapterPlacementMap(chapters: ChapterInfo[]): Map<number, ChapterPlacement> {
  const sorted = chapters
    .slice()
    .sort((a, b) => (a.chapterIdx ?? a.chapterUid ?? 0) - (b.chapterIdx ?? b.chapterUid ?? 0));

  const map = new Map<number, ChapterPlacement>();
  let currentParent = "未识别章节";
  const hasLevel = sorted.some((chapter) => typeof chapter.level === "number");

  for (const chapter of sorted) {
    if (chapter.chapterUid === undefined) continue;
    const title = chapter.title?.trim() || "未命名";

    if (!hasLevel) {
      map.set(chapter.chapterUid, {
        parentChapter: title,
        sectionChapter: title
      });
      continue;
    }

    const level = chapter.level ?? 1;
    if (level <= 1) {
      currentParent = title;
      map.set(chapter.chapterUid, {
        parentChapter: currentParent,
        sectionChapter: title
      });
    } else {
      map.set(chapter.chapterUid, {
        parentChapter: currentParent,
        sectionChapter: title
      });
    }
  }

  return map;
}

export function resolveChapterPlacement(
  chapters: ChapterInfo[],
  chapterUid?: number,
  fallbackTitle?: string
): ChapterPlacement {
  const map = buildChapterPlacementMap(chapters);
  if (chapterUid !== undefined && map.has(chapterUid)) {
    return map.get(chapterUid)!;
  }

  const title = (fallbackTitle || getChapterTitle(chapters, chapterUid) || "未识别章节").trim();
  const split = splitChapterPath(title);
  return {
    parentChapter: split.parentChapter,
    sectionChapter: split.sectionChapter === "未命名小节" ? title : split.sectionChapter
  };
}

export function toBlockQuote(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");
}

export function parseRange(range?: string): { start: number; end: number } | null {
  const match = /^(\d+)-(\d+)$/.exec(range ?? "");
  if (!match) return null;
  return { start: Number(match[1]), end: Number(match[2]) };
}

export function getBookTitle(book: WeChatReadingBook): string {
  return book.title?.trim() || `未命名书籍 ${book.bookId}`;
}

export function splitChapterPath(chapterRaw: string): { parentChapter: string; sectionChapter: string } {
  const text = chapterRaw.replace(/\s+/g, " ").trim();
  if (!text) {
    return { parentChapter: "未识别章节", sectionChapter: "未命名小节" };
  }

  const bySeparator = text.split(/\s*(?:\/|>|»|｜|\|)\s*/).filter(Boolean);
  if (bySeparator.length >= 2) {
    return {
      parentChapter: bySeparator[0],
      sectionChapter: bySeparator.slice(1).join(" / ")
    };
  }

  const cnSectionMatch = text.match(
    /^(第[一二三四五六七八九十百千万0-9]+章[^第]*)\s*(第[一二三四五六七八九十百千万0-9]+节.*)$/
  );
  if (cnSectionMatch) {
    return {
      parentChapter: cnSectionMatch[1].trim(),
      sectionChapter: cnSectionMatch[2].trim()
    };
  }

  return { parentChapter: text, sectionChapter: "未命名小节" };
}

export function normalizeNotes(data: BookSyncData): NormalizedNote[] {
  const chapters = data.chapters;
  const placementMap = buildChapterPlacementMap(chapters);
  const reviewByRange = new Map<string, MineReview[]>();
  const standaloneReviews: MineReview[] = [];

  for (const review of data.reviews) {
    const range = review.review?.range;
    if (range) {
      const list = reviewByRange.get(range) ?? [];
      list.push(review);
      reviewByRange.set(range, list);
    } else {
      standaloneReviews.push(review);
    }
  }

  const place = (chapterUid?: number, fallbackTitle?: string): ChapterPlacement => {
    if (chapterUid !== undefined && placementMap.has(chapterUid)) {
      return placementMap.get(chapterUid)!;
    }
    return resolveChapterPlacement(chapters, chapterUid, fallbackTitle);
  };

  const highlights: NormalizedNote[] = data.bookmarks
    .filter((bookmark) => bookmark.markText?.trim())
    .map((bookmark) => {
      const attachedReviews = bookmark.range ? reviewByRange.get(bookmark.range) ?? [] : [];
      const note = attachedReviews
        .map((review) => review.review?.content?.trim())
        .filter((content): content is string => Boolean(content))
        .join("\n\n");
      const chapterTitle = getChapterTitle(chapters, bookmark.chapterUid);
      const placement = place(bookmark.chapterUid, chapterTitle);
      return {
        id: bookmark.bookmarkId || `${bookmark.bookId}-${bookmark.chapterUid}-${bookmark.range}-${bookmark.createTime}`,
        bookId: data.book.bookId,
        type: "highlight" as const,
        text: bookmark.markText ?? "",
        note: note || undefined,
        chapter: chapterTitle,
        parentChapter: placement.parentChapter,
        sectionChapter: placement.sectionChapter,
        chapterUid: bookmark.chapterUid,
        range: bookmark.range,
        createTime: bookmark.createTime,
        sortKey: `${bookmark.chapterUid ?? 0}:${parseRange(bookmark.range)?.start ?? 0}:${bookmark.createTime ?? 0}`
      };
    });

  const highlightRanges = new Set(data.bookmarks.map((bookmark) => bookmark.range).filter(Boolean));
  const reviews = standaloneReviews
    .concat(data.reviews.filter((review) => review.review?.range && !highlightRanges.has(review.review.range)))
    .filter((review) => review.review?.content?.trim())
    .map((review) => {
      const chapterTitle = review.review?.chapterName || getChapterTitle(chapters, review.review?.chapterUid);
      const placement = place(review.review?.chapterUid, chapterTitle);
      return {
        id: review.review?.reviewId || `${data.book.bookId}-review-${review.review?.createTime ?? ""}-${review.review?.content ?? ""}`,
        bookId: data.book.bookId,
        type: "review" as const,
        text: review.review?.abstract || "",
        note: review.review?.content || "",
        chapter: chapterTitle,
        parentChapter: placement.parentChapter,
        sectionChapter: placement.sectionChapter,
        chapterUid: review.review?.chapterUid,
        range: review.review?.range,
        createTime: review.review?.createTime,
        sortKey: `${review.review?.chapterUid ?? 999999}:${parseRange(review.review?.range)?.start ?? 999999999}:${review.review?.createTime ?? 0}`
      };
    });

  const seen = new Set<string>();
  return highlights
    .concat(reviews)
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    .filter((note) => {
      const key = `${note.type}:${note.bookId}:${note.range ?? ""}:${note.text}:${note.note ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
