import { parseTimestampToSeconds, formatSecondsAsTimestamp, SubtitleCue } from "../utils";
import { parseTranscriptLink, subtitleTextToPlainText, transcriptSeparator } from "./transcript";

export const TRANSCRIPT_BLOCK_LANGUAGE = "smn-transcript";

export interface TranscriptBlockCue {
  start: number;
  end?: number;
  text: string;
  paragraphStart?: boolean;
}

export interface TranscriptBlockData {
  source: string;
  title: string;
  cues: TranscriptBlockCue[];
}

export function formatTranscriptTime(seconds: number): string {
  const milliseconds = Math.round(seconds * 1000);
  return `${formatSecondsAsTimestamp(Math.floor(milliseconds / 1000))}.${String(milliseconds % 1000).padStart(3, "0")}`;
}

export function buildTranscriptBlock(cues: SubtitleCue[], source: string, title: string): string {
  if (!source.trim()) return "";
  const lines: string[] = [];
  for (const cue of cues) {
    if (!Number.isFinite(cue.start) || cue.start < 0 || !Number.isFinite(cue.end) || cue.end <= cue.start) continue;
    const text = subtitleTextToPlainText(cue.text);
    if (text) lines.push(`[${formatTranscriptTime(cue.start)} --> ${formatTranscriptTime(cue.end)}] ${text}`);
  }
  if (!lines.length) return "";
  return [
    `\`\`\`${TRANSCRIPT_BLOCK_LANGUAGE}`,
    `source: ${JSON.stringify(source.trim())}`,
    `title: ${JSON.stringify(title.replace(/\s+/g, " ").trim())}`,
    "",
    ...lines,
    "```",
  ].join("\n");
}

export function parseTranscriptBlock(source: string): TranscriptBlockData | null {
  if (!/^source:\s*/m.test(source)) return parseLegacyTranscriptLinks(source);
  const data: TranscriptBlockData = { source: "", title: "Subtitle transcript", cues: [] };
  let paragraphStart = false;
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      if (data.cues.length) paragraphStart = true;
      continue;
    }
    const metadata = !data.cues.length && line.match(/^(source|title):\s*(.*)$/);
    if (metadata) {
      try {
        const value: unknown = metadata[2].startsWith('"') ? JSON.parse(metadata[2]) : metadata[2];
        if (typeof value !== "string") return null;
        if (metadata[1] === "source") data.source = value.trim();
        else data.title = value.replace(/\s+/g, " ").trim() || "Subtitle transcript";
      } catch { return null; }
      continue;
    }
    const cue = line.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (cue) {
      const range = cue[1].split(/\s*-->\s*/);
      if (range.length > 2) return null;
      const start = parseTimestampToSeconds(range[0]);
      const end = range.length === 2 ? parseTimestampToSeconds(range[1]) : undefined;
      if (start == null || !cue[2].trim()) return null;
      if (range.length === 2 && (end == null || end <= start)) return null;
      data.cues.push({
        start, text: cue[2].replace(/\s+/g, " ").trim(),
        ...(end != null ? { end } : {}),
        ...(paragraphStart ? { paragraphStart: true } : {}),
      });
    } else if (data.cues.length) {
      const previous = data.cues[data.cues.length - 1];
      const text = line.replace(/\s+/g, " ");
      previous.text += (paragraphStart ? "\n\n" : transcriptSeparator(previous.text, text)) + text;
    } else return null;
    paragraphStart = false;
  }
  return data.source && data.cues.length ? data : null;
}

function parseLegacyTranscriptLinks(source: string): TranscriptBlockData | null {
  const pattern = /\[((?:\\.|[^\]\\])*)\]\((obsidian:\/\/smart-media-notes\?[^\s)]+)\)/g;
  const data: TranscriptBlockData = { source: "", title: "Subtitle transcript", cues: [] };
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const target = parseTranscriptLink(match[2]);
    if (!target || data.source && target.source !== data.source) return null;
    const label = match[1].replace(/\\([\\`*{}\[\]()#+.!_|~\-])/g, "$1");
    const text = subtitleTextToPlainText(label);
    if (!text) return null;
    data.source = target.source;
    data.cues.push({ start: target.time, text });
  }
  // Preserve unrelated note text by rejecting selections that contain more than subtitle links.
  if (source.replace(pattern, "").trim()) return null;
  return data.source && data.cues.length ? data : null;
}

export interface TranscriptFragment { cueIndex: number; text: string; }

export function transcriptBlockParagraphs(data: TranscriptBlockData): TranscriptFragment[][] {
  const paragraphs: TranscriptFragment[][] = [[]];
  for (const [cueIndex, cue] of data.cues.entries()) {
    for (const [partIndex, text] of cue.text.split(/\n\s*\n/).entries()) {
      if ((cue.paragraphStart || partIndex > 0) && paragraphs[paragraphs.length - 1].length) paragraphs.push([]);
      if (text.trim()) paragraphs[paragraphs.length - 1].push({ cueIndex, text: text.trim() });
    }
  }
  return paragraphs.filter((paragraph) => paragraph.length);
}

export function transcriptBlockPlainText(data: TranscriptBlockData): string {
  return transcriptBlockParagraphs(data).map((paragraph) => {
    let text = "";
    let previous = "";
    for (const fragment of paragraph) {
      text += transcriptSeparator(previous, fragment.text) + fragment.text;
      previous = fragment.text;
    }
    return text;
  }).join("\n\n");
}

export function createTranscriptTimeline(cues: TranscriptBlockCue[]): (time: number) => number {
  const sorted = cues.map((cue, index) => ({ ...cue, index })).sort((a, b) => a.start - b.start);
  return (time) => {
    if (!Number.isFinite(time) || time < 0) return -1;
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (sorted[mid].start <= time) low = mid + 1;
      else high = mid;
    }
    const current = sorted[low - 1];
    if (!current || time >= (current.end ?? sorted[low]?.start ?? Infinity)) return -1;
    return current.index;
  };
}
