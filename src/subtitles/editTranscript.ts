import { parseTranscriptBlock } from "./transcriptBlock";

export function validateTranscriptEdit(source: string): boolean {
  return !/^\s*(?:`{3,}|~{3,})\s*$/m.test(source) && parseTranscriptBlock(source) !== null;
}

/** Only replace the block whose source the user actually opened for editing. */
export function replaceTranscriptBlock(
  note: string, section: { lineStart: number; lineEnd: number }, original: string, replacement: string,
): string {
  if (!validateTranscriptEdit(replacement)) throw new Error("Invalid transcript format. Keep the source and valid time markers.");
  const eol = note.includes("\r\n") ? "\r\n" : "\n";
  const lines = note.split(/\r?\n/);
  const open = lines[section.lineStart]?.match(/^([ \t]*)(`{3,}|~{3,})smn-transcript\s*$/);
  if (!open) throw new Error("The transcript block has moved. Close and reopen the layout editor.");
  let close = section.lineStart + 1;
  for (; close <= Math.min(section.lineEnd, lines.length - 1); close++) {
    const fence = lines[close].trim();
    if (fence.length >= open[2].length && [...fence].every((character) => character === open[2][0])) break;
  }
  const canonical = (text: string) => text.replace(/\r\n/g, "\n").replace(/\s+$/, "");
  if (close > section.lineEnd || close >= lines.length || canonical(lines.slice(section.lineStart + 1, close).join("\n")) !== canonical(original)) {
    throw new Error("The transcript was modified elsewhere. Reopen the layout editor to avoid overwriting changes.");
  }
  lines.splice(section.lineStart + 1, close - section.lineStart - 1, ...replacement.replace(/\r\n/g, "\n").replace(/\s+$/, "").split("\n"));
  return lines.join(eol);
}
