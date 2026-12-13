import type { DocStats, HeadingItem } from '../types/editor';

export function slugifyHeading(text: string): string {
  return (
    text
      .trim()
      .toLowerCase()
      .replace(/[^\u4e00-\u9fa5a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-') || 'section'
  );
}

export function extractHeadings(markdown: string): HeadingItem[] {
  const headings: HeadingItem[] = [];
  const slugCounts: Record<string, number> = {};
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;

  lines.forEach((line, index) => {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0] as '`' | '~';
      const rest = fenceMatch[2].trim();
      if (!openFenceChar) {
        openFenceChar = ch;
        openFenceLen = marker.length;
        return;
      }
      if (ch === openFenceChar && marker.length >= openFenceLen && rest === '') {
        openFenceChar = null;
        openFenceLen = 0;
        return;
      }
    }
    if (openFenceChar) return;

    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (match) {
      const level = match[1].length;
      // Preserve intra-word underscores (e.g. snake_case identifiers) while stripping emphasis delimiters
      const text = match[2]
        .replace(/[*`~]/g, '')
        .replace(/(^|\s)_+|_+(\s|$)/g, '$1$2')
        .trim();
      const baseSlug = slugifyHeading(text);
      slugCounts[baseSlug] = (slugCounts[baseSlug] || 0) + 1;
      const id = slugCounts[baseSlug] === 1 ? baseSlug : `${baseSlug}-${slugCounts[baseSlug]}`;
      headings.push({ id, level, text, line: index + 1 });
    }
  });

  return headings;
}

export function computeDocStats(markdown: string): DocStats {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return { words: 0, characters: 0, lines: 1, readingMinutes: 0 };
  }
  const cjkChars = (trimmed.match(/[\u4e00-\u9fa5]/g) || []).length;
  const latinWords = (trimmed.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9_'-]+/g) || []).length;
  const words = cjkChars + latinWords;
  const characters = markdown.length;
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n').length;
  const readingMinutes = Math.max(1, Math.ceil(words / 300));
  return { words, characters, lines, readingMinutes };
}
