import { withoutAnnotations } from './annotations';
import { noteSubhead } from '../notes/heading';

export interface PassageAnchor { quote: string; before?: string; after?: string; block?: string; line?: number; }
export interface AnnotationMetadata { id: string; title?: string; tags?: string[]; collapsed?: boolean; anchor?: PassageAnchor; }
export type AnnotationRange = { start: number; end: number };
const META = /^\s*%%smn-note:meta (\{.*\})%%\s*$/;

export function annotationMetadata(markdown: string, range: AnnotationRange, lines = markdown.split(/\r?\n/)): AnnotationMetadata | undefined {
  const line = lines[range.start + 1] || '', match = META.exec(line);
  if (!match || line.length > 16000) return;
  try {
    const data = JSON.parse(match[1]);
    if (!data || typeof data.id !== 'string' || !/^[\w-]{1,100}$/.test(data.id)) return;
    const anchor = data.anchor;
    return { id: data.id, title: typeof data.title === 'string' ? data.title.slice(0, 200) : undefined,
      tags: Array.isArray(data.tags) ? data.tags.filter((tag: unknown): tag is string => typeof tag === 'string' && /^[\p{L}\p{N}_/-]{1,80}$/u.test(tag)).slice(0, 20) : [],
      collapsed: data.collapsed === true,
      anchor: anchor && typeof anchor.quote === 'string' && anchor.quote.trim() ? {
        quote: anchor.quote.slice(0, 4000), before: typeof anchor.before === 'string' ? anchor.before.slice(-100) : undefined,
        after: typeof anchor.after === 'string' ? anchor.after.slice(0, 100) : undefined,
        block: typeof anchor.block === 'string' && /^[\w-]+$/.test(anchor.block) ? anchor.block : undefined,
        line: Number.isInteger(anchor.line) && anchor.line >= 0 ? anchor.line : undefined,
      } : undefined };
  } catch { return; }
}

export function annotationMetadataLine(metadata: AnnotationMetadata): string {
  // Escape comment delimiters and line breaks, including those pasted into a title.
  return `%%smn-note:meta ${JSON.stringify(metadata).replace(/%/g, '\\u0025').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}%%`;
}

export const passageText = (text: string): string => text.replace(/%%[\s\S]*?%%/g, '')
  .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_all, path, alias) => alias || path)
  .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/\^[\w-]+\s*$/gm, '')
  .replace(/[*_`~=#>]/g, '').replace(/\s+/g, ' ').trim();

export function createAnnotationMetadata(markdown: string, quote = '', line?: number, selectionStart?: { line: number; ch: number }): AnnotationMetadata {
  if (line === undefined) return { id: crypto.randomUUID() };
  const lines = markdown.split(/\r?\n/), original = withoutAnnotations(markdown).split(/\r?\n/);
  let end = Math.max(0, Math.min(line, lines.length - 1));
  while (end > 0 && !original[end]?.trim()) end--;
  while (end + 1 < original.length && original[end + 1].trim()) end++;
  let start = selectionStart ? Math.min(end, selectionStart.line) : end;
  while (start > 0 && original[start - 1]?.trim()) start--;
  const paragraph = original.slice(start, end + 1).join('\n'), selected = quote.trim() || passageText(paragraph).slice(0, 1000);
  const hint = selectionStart ? original.slice(start, selectionStart.line).reduce((size, value) => size + value.length + 1, 0) + (selectionStart.ch || 0) : -1;
  const position = quote.trim() ? hint >= 0 && paragraph.slice(hint, hint + quote.trim().length) === quote.trim() ? hint : paragraph.indexOf(quote.trim()) : -1;
  const block = paragraph.match(/\^([\w-]+)\s*(?:\n|$)/)?.[1];
  return { id: crypto.randomUUID(), anchor: selected ? { quote: selected.slice(0, 4000), line: start, block,
    before: position >= 0 ? paragraph.slice(0, position).slice(-100) : undefined,
    after: position >= 0 ? paragraph.slice(position + quote.trim().length).slice(0, 100) : undefined } : undefined };
}

/** Find a source passage after edits; never jump to a stale line without a text match. */
export function annotationSource(markdown: string, range: AnnotationRange, metadata?: AnnotationMetadata): AnnotationRange | undefined {
  const lines = withoutAnnotations(markdown).split(/\r?\n/);
  const anchor = metadata?.anchor;
  if (!anchor) return;
  const needle = passageText(anchor.quote); if (!needle) return;
  let anchoredBlock: AnnotationRange | undefined;
  if (anchor.block) {
    const occurrences = lines.map((line, index) => line.trimEnd().endsWith('^' + anchor.block) ? index : -1).filter(index => index >= 0);
    if (occurrences.length > 1) return;
    if (occurrences.length === 1) {
      const end = occurrences[0]; let start = end;
      if (/^\s*\^[\w-]+\s*$/.test(lines[end])) { start--; while (start > 0 && !lines[start].trim()) start--; }
      while (start > 0 && lines[start - 1].trim()) start--;
      anchoredBlock = { start, end };
    }
  }
  const pieces = lines.map(passageText);
  // Use a normalized projection with source-line coordinates for multiline selections.
  let projection = '', coordinates: number[] = [];
  pieces.forEach((piece, line) => {
    const value = piece + ' ';
    for (let i = 0; i < value.length; i++) {
      const char = value[i];
      if (char === ' ' && projection.endsWith(' ')) continue;
      projection += char; coordinates.push(line);
    }
  });
  const matches: Array<{ start: number; end: number; score: number }> = [];
  let offset = projection.indexOf(needle);
  while (offset >= 0) {
    const start = coordinates[offset], end = coordinates[offset + needle.length - 1];
    if (anchoredBlock && (start < anchoredBlock.start || end > anchoredBlock.end)) { offset = projection.indexOf(needle, offset + 1); continue; }
    const block = anchor.block && lines.slice(start, end + 3).some(line => line.trimEnd().endsWith('^' + anchor.block));
    const before = passageText(anchor.before || ''), after = passageText(anchor.after || '');
    const context = (before && projection.slice(0, offset).trimEnd().endsWith(before) ? 100 : 0)
      + (after && projection.slice(offset + needle.length).trimStart().startsWith(after) ? 100 : 0);
    matches.push({ start, end, score: (block ? 1000 : 0) + context - Math.abs(start - (anchor.line ?? range.start)) / Math.max(1, lines.length) });
    offset = projection.indexOf(needle, offset + 1);
  }
  matches.sort((a, b) => b.score - a.score);
  if (!matches.length || (matches[1] && matches[0].score === matches[1].score)) return;
  return { start: matches[0].start, end: matches[0].end };
}

/** Optional native heading / tag line declares the header, never duplicated in the body. */
export function annotationPresentation(markdown: string, range: AnnotationRange, metadata = annotationMetadata(markdown, range), lines = markdown.split(/\r?\n/)) {
  const headerLines: number[] = [];
  let line = range.start + 1;
  if (META.test(lines[line] || '')) line++;
  while (line < range.end && !lines[line].trim()) line++;
  const heading = noteSubhead(lines[line] || '');
  const tags = (value: string) => [...value.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]{1,80})(?=\s|$)/gu)].map(match => match[1]);
  let title = metadata?.title || '', labels = metadata?.tags || [];
  // Retain the old multiple-tag-only declaration; a single #Title matches timestamps.
  const legacyTags = /^\s*(?:#[\p{L}\p{N}_/-]{1,80}\s+)+#[\p{L}\p{N}_/-]{1,80}\s*$/u.test(lines[line] || '');
  if (heading && !legacyTags) {
    title = passageText(heading.replace(/\s+#+\s*$/, '').replace(/(?:^|\s)#[\p{L}\p{N}_/-]{1,80}(?=\s|$)/gu, '')).slice(0, 200);
    labels = tags(heading); headerLines.push(line++);
    while (line < range.end && !lines[line].trim()) line++;
  }
  if (line < range.end && /^\s*(?:#[\p{L}\p{N}_/-]{1,80}\s*)+$/u.test(lines[line])) {
    labels = [...(heading && !legacyTags ? labels : []), ...tags(lines[line].trim())]; headerLines.push(line++);
  }
  while (line < range.end && !lines[line].trim()) line++;
  const explicitTags = /^\s*tags:\s*((?:#[\p{L}\p{N}_/-]{1,80}\s*)+)$/u.exec(lines[line] || '');
  if (explicitTags) {
    labels.push(...tags(explicitTags[1])); headerLines.push(line);
  }
  return { title, tags: [...new Set(labels)].slice(0, 20), headerLines };
}
