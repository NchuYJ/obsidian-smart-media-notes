import type { SubtitleCue } from "../utils";

export const TRANSCRIPT_ACTION = "smart-media-notes";
export const TRANSCRIPT_LINK_PREFIX = `obsidian://${TRANSCRIPT_ACTION}?`;

export interface TranscriptTarget {
  source: string;
  time: number;
}

export function parseTranscriptTarget(source: string, time: string): TranscriptTarget | null {
  if (!source.trim() || !/^\d+(?:\.\d+)?$/.test(time)) return null;
  const seconds = Number(time);
  if (!Number.isFinite(seconds)) return null;
  return { source: source.trim(), time: seconds };
}

export function parseTranscriptLink(href: string): TranscriptTarget | null {
  if (!href.startsWith(TRANSCRIPT_LINK_PREFIX)) return null;
  try {
    const url = new URL(href);
    return parseTranscriptTarget(url.searchParams.get("source") || "", url.searchParams.get("time") || "");
  } catch {
    return null;
  }
}

export function subtitleTextToPlainText(text: string): string {
  const entities: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lrm: "\u200e", rlm: "\u200f",
  };
  return text
    .replace(/<br\s*\/?\s*>/gi, " ")
    .replace(/<\/?[a-z][^>]*>|<\d{2}:\d{2}(?::\d{2})?\.\d+>/gi, "")
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|lrm|rlm);/gi, (match, entity: string) => {
      const key = entity.toLowerCase();
      if (key[0] !== "#") return entities[key];
      const code = key[1] === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code) : match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

export function transcriptSeparator(previous: string, next: string): string {
  if (!previous) return "";
  const cjkEnd = /[\u2e80-\u9fff\u3040-\u30ff\uff00-\uffef]$/;
  const cjkStart = /^[\u2e80-\u9fff\u3040-\u30ff\uff00-\uffef]/;
  const noSpace = cjkEnd.test(previous) && cjkStart.test(next)
    || /^[，。！？、；：）】》」』…,.!?;:)\]}]/.test(next)
    || /[（【《「『(\[]$/.test(previous);
  return noSpace ? "" : " ";
}

export function buildSubtitleTranscript(cues: SubtitleCue[], source: string, vault: string): string {
  if (!source.trim()) return "";
  let paragraph = "";
  let previousText = "";
  for (const cue of cues) {
    if (!Number.isFinite(cue.start) || cue.start < 0 || !Number.isFinite(cue.end) || cue.end <= cue.start) continue;
    const text = subtitleTextToPlainText(cue.text);
    if (!text) continue;
    const label = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/[\\`*{}\[\]()#+.!_|~\-]/g, "\\$&");
    const params = new URLSearchParams({ vault, source: source.trim(), time: String(cue.start) });
    paragraph += transcriptSeparator(previousText, text);
    paragraph += `[${label}](${TRANSCRIPT_LINK_PREFIX}${params.toString()})`;
    previousText = text;
  }
  return paragraph;
}
