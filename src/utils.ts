export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

import type { TFile } from "obsidian";

export interface MediaFileEntry {
  basename: string;
  path: string;
  playableUrl: string;
  vaultFile: TFile | null;
}

export interface PodcastEpisode {
  title: string;
  url: string;
  date: string;
  duration: string;
  description: string;
}

export interface ResolvedMedia {
  playableUrl: string;
  displayPath: string;
  isVaultFile: boolean;
  isSystemFile?: boolean;
  vaultFile?: TFile;
}

// Default media format lists (user can override via plugin settings)
export const DEFAULT_VIDEO_FORMATS = "mp4,m4v,mov,avi,mkv,webm,flv,ogv,wmv";
export const DEFAULT_AUDIO_FORMATS = "mp3,m4a,m4b,aac,ogg,oga,wav,flac,opus,wma";

// Mutable shared media extension lists — updated from plugin settings
// Start with the full default combined list
let _currentVideoFormats = DEFAULT_VIDEO_FORMATS;
let _currentAudioFormats = DEFAULT_AUDIO_FORMATS;

function buildCombined(): string[] {
  return [...new Set([
    ..._currentVideoFormats.split(","),
    ..._currentAudioFormats.split(","),
  ])];
}

export let MEDIA_EXTENSIONS: string[] = buildCombined();
export let MEDIA_URL_EXTENSION_RE: RegExp = new RegExp(
  "\\.(" + buildCombined().join("|") + ")$", "i"
);
export let AUDIO_EXTENSIONS_RE: RegExp = new RegExp(
  "\\.(" + DEFAULT_AUDIO_FORMATS.split(",").join("|") + ")(\\?.*)?$", "i"
);

/** Update media extension lists from settings (called from plugin.loadSettings) */
export function setMediaFormats(videoFormats: string, audioFormats: string): void {
  _currentVideoFormats = videoFormats || DEFAULT_VIDEO_FORMATS;
  _currentAudioFormats = audioFormats || DEFAULT_AUDIO_FORMATS;
  MEDIA_EXTENSIONS = buildCombined();
  const all = buildCombined();
  MEDIA_URL_EXTENSION_RE = new RegExp("\\.(" + all.join("|") + ")$", "i");
  AUDIO_EXTENSIONS_RE = new RegExp(
    "\\.(" + _currentAudioFormats.split(",").join("|") + ")(\\?.*)?$", "i"
  );
}

/** Get the current video format list as a string array */
export function getVideoFormats(): string[] {
  return _currentVideoFormats.split(",");
}

/** Get the current audio format list as a string array */
export function getAudioFormats(): string[] {
  return _currentAudioFormats.split(",");
}

/** Check whether a URL or path points to an audio file. */
export function isAudioFile(url: string): boolean {
  return AUDIO_EXTENSIONS_RE.test(url);
}

/** Check whether a URL points to an HLS / m3u8 playlist. */
export function isHlsUrl(url: string): boolean {
  return /\.m3u8(?:[/?#]|$)/i.test(normalizeMediaCandidate(url));
}

/** Check whether a URL is a Bilibili page or short link. */
export function isBilibiliUrl(url: string): boolean {
  const trimmed = normalizeMediaCandidate(url);
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return /(^|\.)bilibili\.com$/.test(host) || host === "b23.tv";
  } catch {
    return false;
  }
}

/** Convert a Bilibili video page to its official iframe URL; return null for unresolved short links. */
export function toBilibiliEmbedUrl(url: string, startSeconds = 0): string | null {
  const trimmed = normalizeMediaCandidate(url);
  try {
    const parsed = new URL(trimmed);
    const path = parsed.pathname;
    const page = parsed.searchParams.get("p") || parsed.searchParams.get("page") || "1";
    const bvid = parsed.searchParams.get("bvid") || path.match(/\/video\/(BV[0-9A-Za-z]+)/i)?.[1];
    const aid = parsed.searchParams.get("aid") || path.match(/\/video\/av(\d+)/i)?.[1];
    const embed = new URL("https://player.bilibili.com/player.html");
    embed.searchParams.set("page", page);
    embed.searchParams.set("autoplay", "0");
    if (startSeconds > 0) {
      const seconds = Math.max(0, Math.floor(startSeconds));
      embed.searchParams.set("t", String(seconds));
      embed.searchParams.set("start_progress", String(seconds * 1000));
    }
    if (bvid) {
      embed.searchParams.set("bvid", bvid);
      return embed.toString();
    }
    if (aid) {
      embed.searchParams.set("aid", aid);
      return embed.toString();
    }
  } catch {
    // not a valid URL
  }
  return null;
}

export function toBilibiliWatchUrlAtTime(url: string, seconds: number): string | null {
  const trimmed = normalizeMediaCandidate(url);
  try {
    const parsed = new URL(trimmed);
    parsed.searchParams.set("t", String(Math.max(0, Math.floor(seconds))));
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isYouTubeUrl(url: string): boolean {
  const trimmed = normalizeMediaCandidate(url);
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return (
      host === "youtu.be" ||
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    );
  } catch {
    return false;
  }
}

export function toYouTubeUrlAtTime(url: string, seconds: number): string | null {
  const trimmed = normalizeMediaCandidate(url);
  try {
    const parsed = new URL(trimmed);
    const safeSeconds = Math.max(0, Math.floor(seconds));
    const host = parsed.hostname.toLowerCase();
    let videoId = "";
    if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").filter(Boolean)[0] || "";
    } else if (parsed.pathname.startsWith("/embed/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] || "";
    } else if (parsed.pathname.startsWith("/shorts/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] || "";
    } else {
      videoId = parsed.searchParams.get("v") || "";
    }
    if (videoId) {
      const watchUrl = new URL("https://www.youtube.com/watch");
      watchUrl.searchParams.set("v", videoId);
      watchUrl.searchParams.set("t", String(safeSeconds) + "s");
      return watchUrl.toString();
    }
    if (parsed.hostname.toLowerCase() === "youtu.be") {
      parsed.searchParams.set("t", String(safeSeconds));
      return parsed.toString();
    }
    parsed.searchParams.set("t", String(safeSeconds));
    parsed.searchParams.set("start", String(safeSeconds));
    return parsed.toString();
  } catch {
    return null;
  }
}

export function toYouTubeWatchUrl(url: string): string {
  const trimmed = normalizeMediaCandidate(url);
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    let videoId = "";
    if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").filter(Boolean)[0] || "";
    } else if (parsed.pathname.startsWith("/embed/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] || "";
    } else if (parsed.pathname.startsWith("/shorts/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] || "";
    } else {
      videoId = parsed.searchParams.get("v") || "";
    }
    if (!videoId) return trimmed;
    const watchUrl = new URL("https://www.youtube.com/watch");
    watchUrl.searchParams.set("v", videoId);
    return watchUrl.toString();
  } catch {
    return trimmed;
  }
}

export function toYouTubeEmbedUrl(url: string, startSeconds = 0): string | null {
  const trimmed = normalizeMediaCandidate(url);
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    let videoId = "";
    if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").filter(Boolean)[0] || "";
    } else if (parsed.pathname.startsWith("/embed/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] || "";
    } else if (parsed.pathname.startsWith("/shorts/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] || "";
    } else {
      videoId = parsed.searchParams.get("v") || "";
    }
    if (!videoId) return null;
    const embed = new URL(`https://www.youtube-nocookie.com/embed/${videoId}`);
    embed.searchParams.set("rel", "0");
    embed.searchParams.set("modestbranding", "1");
    embed.searchParams.set("playsinline", "1");
    embed.searchParams.set("autoplay", "0");
    if (startSeconds > 0) {
      embed.searchParams.set("start", String(Math.max(0, Math.floor(startSeconds))));
    }
    return embed.toString();
  } catch {
    return null;
  }
}

export function toExternalTimestampUrl(url: string, seconds: number): string | null {
  if (isBilibiliUrl(url)) return toBilibiliWatchUrlAtTime(url, seconds);
  if (isYouTubeUrl(url)) return toYouTubeUrlAtTime(url, seconds);
  return null;
}

export function formatSecondsAsTimestamp(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Number(totalSeconds || 0));
  const leadingZero = (num: number) =>
    num < 10 ? "0" + Math.floor(num) : Math.floor(num).toString();
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds - hours * 3600) / 60);
  const seconds = Math.floor(safeSeconds - hours * 3600 - minutes * 60);
  return (hours > 0 ? leadingZero(hours) + ":" : "") +
    leadingZero(minutes) + ":" + leadingZero(seconds);
}

export function parseTimestampToSeconds(value: string): number | null {
  if (!/^\d+(?::\d+){1,2}(?:[.,]\d+)?$/.test(value.trim())) return null;
  const parts = value.trim().replace(",", ".").split(":").map((v) => Number(v));
  if (parts.some((part) => !Number.isFinite(part))) return null;
  const [hh, mm, ss] = parts.length === 3 ? parts : [0, parts[0], parts[1]];
  const seconds = hh * 3600 + mm * 60 + ss;
  return ss < 60 && (parts.length === 2 || mm < 60) && Number.isFinite(seconds) ? seconds : null;
}

export function parseSubtitleFile(content: string, fileName?: string): SubtitleCue[] {
  const normalized = content.replace(/\r/g, "").trim();
  if (!normalized) return [];

  return normalized.split(/\n\s*\n/).map((block) => block.trim())
    .filter(Boolean).map((block) => {
      if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(block)) return null;
      const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
      const timeLine = lines.find((line) => line.includes("-->"));
      if (!timeLine) return null;
      const [startRaw, endRaw] = timeLine.split("-->").map((item) => item.trim().split(/\s+/)[0]);
      const text = lines.slice(lines.indexOf(timeLine) + 1).join(" ").trim();
      const start = parseTimestampToSeconds(startRaw);
      const end = parseTimestampToSeconds(endRaw);
      if (start == null || end == null || end <= start || !text) return null;
      return { start, end, text };
    }).filter((cue): cue is SubtitleCue => cue !== null).sort((a, b) => a.start - b.start);
}

export function findCueAtTime(subtitles: SubtitleCue[], currentTime: number): SubtitleCue | null {
  return subtitles.find(
    (cue) => currentTime >= cue.start && currentTime <= cue.end,
  ) || null;
}

export function urlToSafeName(url: string): string {
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    hash = (hash << 5) - hash + url.charCodeAt(i);
    hash |= 0;
  }
  const absHash = Math.abs(hash).toString(36);
  let name = url.replace(/^https?:\/\//i, "")
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60);
  if (name.length < 3) name = absHash;
  return name + "_" + absHash.slice(0, 6);
}

export function urlToReadableSubtitleName(
  url: string,
  subtitleFileName?: string,
  hashSource?: string,
): string {
  const safePart = (value: string, maxLength: number) =>
    value
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, maxLength);
  let label = "";
  try {
    const parsed = new URL(normalizeMediaCandidate(url));
    const host = parsed.hostname.replace(/^www\./, "");
    const youtubeId = parsed.searchParams.get("v");
    const bilibiliId = parsed.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i)?.[1];
    const pathName = parsed.pathname.split("/").filter(Boolean).pop() || host;
    label = bilibiliId || youtubeId || `${host}_${pathName}`;
  } catch {
    label = url.split(/[\\/]/).pop() || url;
  }
  const subtitleBase = subtitleFileName ? safePart(subtitleFileName, 28) : "";
  const mediaBase = safePart(label, 58) || "subtitle";
  const hash = urlToSafeName(hashSource || url).split("_").pop() || "media";
  return [mediaBase, subtitleBase, hash].filter(Boolean).join("__");
}

export function normalizeMediaCandidate(value: unknown): string {
  if (!value || typeof value !== "string") return "";
  let normalized = value.trim();
  const markdownMatch = normalized.match(/^\[[^\]]*\]\((https?:\/\/[^\s)]+)\)$/i);
  if (markdownMatch) normalized = markdownMatch[1].trim();
  if (normalized.startsWith("<") && normalized.endsWith(">")) {
    normalized = normalized.slice(1, -1).trim();
  }
  if ((normalized.startsWith('"') && normalized.endsWith('"')) ||
      (normalized.startsWith("'") && normalized.endsWith("'"))) {
    normalized = normalized.slice(1, -1).trim();
  }
  if (/^https?:\/\//i.test(normalized)) {
    normalized = normalized.replace(/[，。,.;；!?！？]+$/g, "");
  }
  return normalized;
}

export function isPlayableMedia(url: string): boolean {
  if (!url || typeof url !== "string") return false;
  const trimmed = normalizeMediaCandidate(url);
  if (!trimmed) return false;
  if (/^blob:/i.test(trimmed) || /^app:\/\//i.test(trimmed) || /^file:\/\//i.test(trimmed)) {
    return true;
  }
  if (/\.(mp3|m4a|m4b|aac|ogg|oga|wav|wma|flac|opus|webm|mp4|mov|avi|mkv|wmv|flv|ogv|webm|m3u8|mpd)(\?.*)?$/i.test(trimmed)) {
    return true;
  }
  if (isBilibiliUrl(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (MEDIA_URL_EXTENSION_RE.test(parsed.pathname)) return true;
  } catch (_) { /* not a URL */ }
  return /^(https?:\/\/)?[^\s]+\.(mp3|m4a|aac|ogg)(\?.*)?$/i.test(trimmed);
}

// ============================================================

/** Parse a timestamp-url block source into alias and URL.
 *  Two-line format:  alias\nhttps://...  → { alias, url }
 *  Single-line:      https://...         → { url }
 */
/** Parse a timestamp-url block source into alias and URL.
 *  Supported formats:
 *    name | https://...        — single-line pipe (preferred)
 *    [title](link)             — markdown link (YouTube paste, etc.)
 *    name\nhttps://...         — two-line (legacy)
 *    https://...               — URL only
 *    /path/to/file.mp4         — file path
 */
export function parseTimestampUrlBlock(source: string): { alias?: string; url: string } {
  const s = source.trim();
  // Format 1: markdown link [title](url)
  const mdMatch = s.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
  if (mdMatch) {
    return { alias: mdMatch[1].trim(), url: mdMatch[2].trim() };
  }
  // Format 2: name | link  (pipe-separated single line)
  const pipeIdx = s.indexOf("|");
  if (pipeIdx > 0) {
    const alias = s.substring(0, pipeIdx).trim();
    const link = s.substring(pipeIdx + 1).trim();
    if (link) return { alias: alias || undefined, url: link };
  }
  // Format 3: name\nlink (two-line legacy)
  const lines = s.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2) {
    const last = lines[lines.length - 1];
    const isUrl = /^https?:\/\//i.test(last);
    const isPath = /^(\/|[A-Za-z]:\\)/.test(last);  // Unix / Windows path
    if (isUrl || isPath) {
      return { alias: lines[0], url: last };
    }
    // If last line isn't a URL/path, treat entire source as URL
  }
  // Format 4: URL / path only
  return { url: s };
}

// Dictation mode: text comparison
// ============================================================

/** Word comparison result. */
export interface WordDiff {
  word: string;
  correct: boolean; // true = green (correct), false = red (incorrect).
}

/**
 * Compare user input with the original subtitle and mark each word as correct or incorrect.
 *
 * Algorithm:
 *   1. Normalize by removing punctuation and converting to lowercase.
 *   2. Align matching words greedily in sequence.
 *   3. Mark matches green, extra input words red, and missing reference words red.
 */
export function compareDictation(
  userText: string,
  referenceText: string,
): { userWords: WordDiff[]; refWords: string[]; allCorrect: boolean } {
  // Split on whitespace and punctuation, preserving the original case.
  const tokenize = (s: string) =>
    s.trim().split(/\s+/).filter((w) => w.length > 0);
  const normalize = (s: string) =>
    s.toLowerCase().replace(/[^\w\s'-]/g, "").trim();

  const userRaw = tokenize(userText);
  const refRaw = tokenize(referenceText);
  const userNorm = userRaw.map(normalize);
  const refNorm = refRaw.map(normalize);

  // For each input word, find the next unmatched identical reference word.
  const used = new Array(refNorm.length).fill(false);
  const userWords: WordDiff[] = [];

  for (const [wi, uw] of userNorm.entries()) {
    let matched = false;
    // Search the reference words first.
    for (let ri = 0; ri < refNorm.length; ri++) {
      if (!used[ri] && refNorm[ri] === uw) {
        used[ri] = true;
        matched = true;
        break;
      }
    }
    userWords.push({ word: userRaw[wi], correct: matched });
  }

  // Unmatched reference words were omitted from the input.
  const missedWords: string[] = [];
  for (let ri = 0; ri < refNorm.length; ri++) {
    if (!used[ri]) missedWords.push(refRaw[ri]);
  }

  const allCorrect = missedWords.length === 0 &&
    userWords.every((w) => w.correct);

  return { userWords, refWords: missedWords, allCorrect };
}

/**
 * Format comparison results as colored HTML for insertion into Obsidian notes.
 * Obsidian supports inline HTML.
 */
export function formatDictationResult(
  diff: { userWords: WordDiff[]; refWords: string[] },
  subtitleText: string,
): string {
  const parts: string[] = [];

  // User input row.
  parts.push('<p><b>Your input:</b><br>');
  for (const w of diff.userWords) {
    if (w.correct) {
      parts.push(`<span style="color:green;font-weight:600">${w.word}</span> `);
    } else {
      parts.push(`<span style="color:red;font-weight:600">${w.word}</span> `);
    }
  }
  parts.push('</p>');

  // Original subtitle row.
  parts.push('<p><b>Original:</b><br>');
  parts.push(`<span style="color:var(--text-normal)">${subtitleText}</span>`);
  parts.push('</p>');

  // Omitted words.
  if (diff.refWords.length > 0) {
    parts.push(
      `<p><b>Missed:</b> <span style="color:orange">${diff.refWords.join(", ")}</span></p>`,
    );
  }

  return parts.join("\n");
}
