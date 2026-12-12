import type {
  LibraryEntry,
  ResumeBullet,
  ResumeDocument,
  ResumeItem,
} from "./types";
import { uid } from "./utils";

function cloneSpans<T extends { text: string; bold?: boolean; italic?: boolean }>(
  spans: T[],
) {
  return spans.map((span) => ({ ...span }));
}

export function cloneLibraryBullet(bullet: ResumeBullet): ResumeBullet {
  return {
    id: uid(),
    content: cloneSpans(bullet.content),
  };
}

export function cloneLibraryItem(item: ResumeItem): ResumeItem {
  return {
    id: uid(),
    title: cloneSpans(item.title),
    subtitle: cloneSpans(item.subtitle),
    title_style: { ...item.title_style },
    subtitle_style: { ...item.subtitle_style },
    date: item.date,
    bullets: item.bullets.map(cloneLibraryBullet),
  };
}

function richTextFingerprint(
  spans: Array<{ text: string; bold?: boolean; italic?: boolean }>,
) {
  return spans.map((span) => [span.text, Boolean(span.bold), Boolean(span.italic)]);
}

export function bulletFingerprint(bullet: ResumeBullet) {
  return JSON.stringify(richTextFingerprint(bullet.content));
}

export function itemFingerprint(item: ResumeItem) {
  return JSON.stringify({
    title: richTextFingerprint(item.title),
    subtitle: richTextFingerprint(item.subtitle),
    title_style: item.title_style,
    subtitle_style: item.subtitle_style,
    date: item.date,
    bullets: item.bullets.map(bulletFingerprint),
  });
}

export function appendLibraryItem(
  document: ResumeDocument,
  sectionId: string,
  entry: LibraryEntry,
): { document: ResumeDocument; added: boolean } {
  const section = document.sections.find((value) => value.id === sectionId);
  if (!section) return { document, added: false };
  const fingerprint = itemFingerprint(entry.item);
  if (section.items.some((item) => itemFingerprint(item) === fingerprint)) {
    return { document, added: false };
  }
  const item = cloneLibraryItem(entry.item);
  return {
    added: true,
    document: {
      ...document,
      sections: document.sections.map((value) =>
        value.id === sectionId ? { ...value, items: [...value.items, item] } : value,
      ),
    },
  };
}

export function appendLibraryBullet(
  document: ResumeDocument,
  sectionId: string,
  itemId: string,
  bullet: ResumeBullet,
): { document: ResumeDocument; added: boolean } {
  const result = appendLibraryBullets(document, sectionId, itemId, [bullet]);
  return { document: result.document, added: result.count > 0 };
}

export function appendLibraryBullets(
  document: ResumeDocument,
  sectionId: string,
  itemId: string,
  bullets: ResumeBullet[],
) {
  const item = document.sections
    .find((section) => section.id === sectionId)
    ?.items.find((value) => value.id === itemId);
  if (!item) return { document, count: 0 };

  const seen = new Set(item.bullets.map(bulletFingerprint));
  const additions: ResumeBullet[] = [];
  for (const bullet of bullets) {
    const key = bulletFingerprint(bullet);
    if (seen.has(key) || !bullet.content.some((span) => span.text.trim())) continue;
    seen.add(key);
    additions.push(cloneLibraryBullet(bullet));
  }
  if (!additions.length) return { document, count: 0 };
  return {
    count: additions.length,
    document: {
      ...document,
      sections: document.sections.map((section) =>
        section.id === sectionId
          ? {
              ...section,
              items: section.items.map((value) =>
                value.id === itemId
                  ? { ...value, bullets: [...value.bullets, ...additions] }
                  : value,
              ),
            }
          : section,
      ),
    },
  };
}
