export const NOTE_START = '%%smn-note:start%%';
export const NOTE_END = '%%smn-note:end%%';

/** A native-editing command must not split YAML, a code fence or a multiline comment. */
export function canPlaceNoteBoundary(markdown: string, beforeLine: number): boolean {
  const lines = markdown.split(/\r?\n/);
  let fence = '', count = 0, comment = false;
  if (/^\uFEFF?---\s*$/.test(lines[0] || '')) {
    const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (end < 0 || beforeLine <= end) return false;
  }
  for (let i = 0; i < beforeLine; i++) {
    const line = lines[i] || '';
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!comment && marker) {
      if (!fence) { fence = marker[1][0]; count = marker[1].length; }
      else if (marker[1][0] === fence && marker[1].length >= count && !marker[2].trim()) fence = '';
    }
    if (!fence && (line.match(/%%/g)?.length ?? 0) % 2) comment = !comment;
  }
  return !fence && !comment;
}

export function annotationRanges(markdown: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let start = -1, depth = 0, fence = '', count = 0, comment = false, yaml = false;
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && /^\uFEFF?---\s*$/.test(line)) { yaml = true; continue; }
    if (yaml) { if (/^(---|\.\.\.)\s*$/.test(line)) yaml = false; continue; }
    if (!fence && !comment && /^\s*%%smn-note:(start|end)%%\s*$/.test(line)) {
      if (line.trim() === NOTE_START) { if (!depth++) start = i; }
      else if (depth && !--depth) ranges.push({ start, end: i });
      continue;
    }
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!comment && marker) {
      if (!fence) { fence = marker[1][0]; count = marker[1].length; }
      else if (marker[1][0] === fence && marker[1].length >= count && !marker[2].trim()) fence = '';
    }
    if (!fence && (line.match(/%%/g)?.length ?? 0) % 2) comment = !comment;
  }
  // An unfinished region must never hide the rest of the book.
  return ranges;
}

export function annotationRegion(note: string, metadataLine = ''): string {
  const header = `${NOTE_START}${metadataLine ? '\n' + metadataLine : ''}`;
  return note ? `${header}\n\n${note}\n\n${NOTE_END}` : `${header}\n\n${NOTE_END}`;
}

/** Blank excluded lines so source coordinates are preserved. Fenced examples stay intact. */
export function withoutAnnotations(markdown: string): string {
  const excluded = annotationRanges(markdown);
  let range = 0;
  let note = false, fence = '', count = 0;
  return markdown.split('\n').map((line, i) => {
    while (excluded[range] && excluded[range].end < i) range++;
    if (excluded[range] && excluded[range].start <= i) return '';
    if (note && /^\s{0,3}>/.test(line)) return '';
    note = false;
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) { fence = marker[1][0]; count = marker[1].length; }
      else if (marker[1][0] === fence && marker[1].length >= count && !marker[2].trim()) fence = '';
      return line;
    }
    if (!fence && /^\s{0,3}>\s*\[!smn-note\][+-]?(?:\s|$)/i.test(line)) { note = true; return ''; }
    return line;
  }).join('\n');
}

/** Export marked notes on the contents page without duplicating its generated chapter list. */
export function onlyAnnotations(markdown: string): string {
  const ranges = annotationRanges(markdown), lines = markdown.split(/\r?\n/);
  const selected = new Set<number>();
  for (const range of ranges) for (let line = range.start; line <= range.end; line++) selected.add(line);
  let callout = false, fence = '', count = 0;
  return lines.map((line, index) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) { fence = marker[1][0]; count = marker[1].length; }
      else if (marker[1][0] === fence && marker[1].length >= count && !marker[2].trim()) fence = '';
    }
    if (!fence && /^\s{0,3}>\s*\[!smn-note\][+-]?(?:\s|$)/i.test(line)) callout = true;
    else if (!/^\s{0,3}>/.test(line)) callout = false;
    return selected.has(index) || callout ? line : '';
  }).join('\n').trim();
}

export function insertAnnotation(markdown: string, afterLine: number, note: string, metadataLine = ''): string {
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  let end = Math.max(0, Math.min(afterLine, lines.length - 1));
  // Preserve multiline paragraphs, list items and their trailing block identifier.
  while (end + 1 < lines.length && lines[end + 1].trim()) end++;
  if (/^\s*\^[\w-]+\s*$/.test(lines[end + 2] || '')) end += 2;
  const region = annotationRegion(note, metadataLine).replace(/\r?\n/g, newline);
  if (!markdown) return region;
  // Reuse the paragraph separator already following the source instead of adding another.
  const separator = end + 1 < lines.length && !lines[end + 1].trim() ? [] : [''];
  lines.splice(end + 1, 0, '', region, ...separator);
  return lines.join(newline);
}
