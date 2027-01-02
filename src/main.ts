import { bilibiliMode, playbackTracks, trackModes, type PlaybackOverride, type SavedTracks, type TrackMode } from './media/playback';
import { extractionFailure } from './media/diagnostics';
import { YTDLP_BASE_ARGS, ytdlpArgs, ytdlpSite } from './media/ytdlp';
import {
  App,
  Editor,
  FuzzySuggestModal,
  MarkdownView,
  Modal,
  Notice,
  Plugin,
  Platform,
  WorkspaceLeaf,
  normalizePath,
  requestUrl,
  TFile,
} from "obsidian";
import { noteSubhead } from './notes/heading';
import type { PlayerHandle } from './media/player';
import type { StreamInfo } from './media/splitStreams';
import { chooseFormat, formatMenu, linkExpiry, type DirectUrlCandidate, type FormatMenu } from './media/directFormats';
import { restorePluginSettings, type PersistedSettingsData } from './storage/pluginSettings';
import { PodcastModal } from './view/PodcastModal';

import {
  SmartMediaNotesSettings,
  DEFAULT_SETTINGS,
  TimestampPluginSettingTab,
  TimestampEntry,
} from "./settings";
import { VideoView, VIDEO_VIEW, type VideoEphemeralState } from "./view/VideoView";
import { MediaLibraryView, LIBRARY_VIEW } from "./library/MediaLibraryView";
import { resolveBilibiliSource } from "./media/bilibiliResolver";
import { parseTranscriptTarget, TRANSCRIPT_ACTION, TRANSCRIPT_LINK_PREFIX } from "./subtitles/transcript";
import { buildTranscriptBlock, parseTranscriptBlock, TRANSCRIPT_BLOCK_LANGUAGE } from "./subtitles/transcriptBlock";
import { TranscriptPlayback } from "./subtitles/playback";
import { replaceTranscriptBlock } from "./subtitles/editTranscript";
import { TranscriptLayoutModal } from "./view/TranscriptLayoutModal";
import { TranscriptBlock } from "./view/TranscriptBlock";
import { TranscriptLinks } from "./view/TranscriptLinks";
import { SubtitleTranscriptModal } from "./view/SubtitleTranscriptModal";
import { VaultSubtitleModal } from "./view/VaultSubtitleModal";
import { registerBookImport } from "./documents/integration";
import { registerVoice, VoiceLibrary } from "./voice/integration";
import { registerBookReading } from "./documents/reading";
import { registerNoteAttachments } from "./notes/attachments";
import { registerBookAnnotationAttachments } from "./notes/bookAttachments";
import {
  formatSecondsAsTimestamp,
  parseTimestampToSeconds,
  parseSubtitleFile,
  urlToSafeName,
  urlToReadableSubtitleName,
  normalizeMediaCandidate,
  isPlayableMedia,
  isBilibiliUrl,
  MEDIA_EXTENSIONS,
  MEDIA_URL_EXTENSION_RE,
  isAudioFile,
  isHlsUrl,
  setMediaFormats,
  getVideoFormats,
  compareDictation,
  formatDictationResult,
  SubtitleCue,
  parseTimestampUrlBlock,
  ResolvedMedia,
  MediaFileEntry,
  PodcastEpisode,
  isYouTubeUrl,
  toYouTubeWatchUrl,
  toExternalTimestampUrl,
} from "./utils";

interface SubtitleIndexData {
  version: number;
  subtitleFileMap: Record<string, string>;
}

interface DirectUrlEntry extends SavedTracks {
  originalUrl: string;
  title?: string;
  extractor?: string;
  resolvedAt: number;
  invalidatedAt?: number;
  invalidReason?: string;
  format?: { videoId: string; audioId?: string; label: string };
}

interface DirectUrlMapData {
  version: number;
  entries: Record<string, DirectUrlEntry>;
}



interface SubtitleReferenceIndex {
  keys: Set<string>;
  labelsByKey: Map<string, Set<string>>;
}

interface SubtitleLibraryItem {
  path: string;
  exists: boolean;
  status: "linked" | "unused" | "missing";
  mappedKeys: string[];
  activeKeys: string[];
  labels: string[];
}

interface TimestampNode {
  time: string;
  subhead: string;
  label: string;
  seconds: number;
  mediaUrl?: string;
  preview?: string;
  previewStartLine?: number;
  previewEndLine?: number;
}

interface NodeFileSystem {
  readFileSync(path: string): Uint8Array;
  readdirSync(
    path: string,
    options: { withFileTypes: true },
  ): Array<{ name: string; isDirectory(): boolean }>;
}

interface NodePathModule {
  extname(path: string): string;
  join(...parts: string[]): string;
  basename(path: string, suffix?: string): string;
}

interface NodeChildProcess {
  execFile(
    file: string,
    args: string[],
    options: { timeout?: number; maxBuffer?: number; windowsHide?: boolean },
    callback: (error: unknown, stdout: string, stderr: string) => void,
  ): void;
}

const ERRORS: Record<string, string> = {
  INVALID_URL:
    "\n> [!error] Invalid Media URL\n> The highlighted link is not a valid video or audio url. Please try again with a valid link.\n",
  NO_ACTIVE_VIDEO:
    "\n> [!caution] No Media Open\n> Open a video or audio file before using this hotkey.\n Highlight a media link and use 'Open media player' or pick a file from the vault.\n",
  NO_ACTIVE_SUBTITLE:
    "\n> [!info] No Active Subtitle\n> Import a subtitle file first, then move playback to a spoken line before inserting subtitle notes.\n",
  VOICE_RECORDING_UNAVAILABLE:
    "\n> [!warning] Voice Recording Unavailable\n> Your environment does not expose microphone recording APIs for this Obsidian window.\n",
};

function buildTimestampBlockFromSelection(selection: string): string | null {
  const matches = selection
    .replace(/\uFF1A/g, ":")
    .match(/\b\d{1,2}:\d{1,2}(?::\d{1,2})?\b/g);
  if (!matches?.length) return null;
  const normalized = matches
    .map((match) => parseTimestampToSeconds(match))
    .filter((seconds): seconds is number => seconds != null)
    .map((seconds) => formatSecondsAsTimestamp(seconds));
  if (!normalized.length) return null;
  return "```timestamp\n" + normalized.join("\n") + "\n```\n";
}

function vaultMediaPath(source: string): string | null {
  const path = source.replace(/^vault:\/\//, "");
  if (/^(?:[a-z][a-z\d+.-]*:|__system__:|[\\/])/i.test(path)) return null;
  return MEDIA_URL_EXTENSION_RE.test(path) ? path : null;
}

function matchesSavedMedia(entry: TimestampEntry, url: string, notePath: string): boolean {
  if (entry.notePath !== notePath) return false;
  // Older entries stored a device-specific resource URL alongside the vault path.
  return entry.url === url || (entry.displayPath === url && !!vaultMediaPath(url) && !/^https?:/i.test(entry.url));
}

export default class SmartMediaNotesPlugin extends Plugin {
  settings!: SmartMediaNotesSettings;
  player: PlayerHandle | null = null;
  setPlaying: ((playing: boolean) => void) | null = null;
  currentUrl: string | null = null;
  currentUrlKey: string | null = null;
  currentUrlCanSeek: boolean = false;
  currentMediaAlias: string = "";
  currentMediaSourceUrl: string = "";
  currentMediaDisplayPath: string = "";
  currentMediaVaultFile: TFile | null = null;
  mobileTimestampRailEl: HTMLElement | null = null;
  mobileTimestampRailView: MarkdownView | null = null;
  mobileTimestampRailEditMode: boolean = false;
  currentSubtitle: SubtitleCue | null = null;
  readonly transcriptPlayback = new TranscriptPlayback();
  directUrlMap: Record<string, DirectUrlEntry> = {};
  private directFormats = new Map<string, FormatMenu>();
  private directUrlResolutions?: Map<string, Promise<void>>;
  editor: Editor | null = null;
  readonly voiceLibrary = new VoiceLibrary(this);

  dictationMode: boolean = false;
  dictationLoopTimer: number | null = null;

  private getNodeFs(): NodeFileSystem | null {
    const globalWithRequire = globalThis as typeof globalThis & {
      require?: (id: string) => unknown;
    };
    const mod = globalWithRequire.require?.("fs");
    return mod as NodeFileSystem | null;
  }

  private getNodePath(): NodePathModule | null {
    const globalWithRequire = globalThis as typeof globalThis & {
      require?: (id: string) => unknown;
    };
    const mod = globalWithRequire.require?.("path");
    return mod as NodePathModule | null;
  }

  private getNodeChildProcess(): NodeChildProcess | null {
    const globalWithRequire = globalThis as typeof globalThis & {
      require?: (id: string) => unknown;
    };
    const mod = globalWithRequire.require?.("child_process");
    return mod as NodeChildProcess | null;
  }

  async onload(): Promise<void> {
    this.registerView(VIDEO_VIEW, (leaf) => new VideoView(leaf));
    this.registerView(
      LIBRARY_VIEW,
      (leaf) => new MediaLibraryView(leaf, this),
    );

    await this.loadSettings();

    registerBookImport(this);

    this.registerMarkdownCodeBlockProcessor(TRANSCRIPT_BLOCK_LANGUAGE, (source, el, ctx) => {
      const data = parseTranscriptBlock(source);
      if (!data) {
        el.createDiv({ cls: "smn-transcript-error", text: 'Invalid transcript block. Keep source: "media URL or path" and [00:01.250] Subtitle text.' });
        return;
      }
      ctx.addChild(new TranscriptBlock(el, data, (target) => this.seekToTranscriptSource(target.source, target.time), {
        playback: this.transcriptPlayback,
        edit: () => new TranscriptLayoutModal(this.app, source, (updated) =>
          this.saveTranscriptLayout(ctx.sourcePath, () => ctx.getSectionInfo(el), source, updated)).open(),
      }));
    });
    this.registerMarkdownPostProcessor((el, ctx) => {
      if (!el.querySelector(`a[href^="${TRANSCRIPT_LINK_PREFIX}"]`)) return;
      ctx.addChild(new TranscriptLinks(el, (target) => this.seekToTranscriptSource(target.source, target.time)));
    });
    this.registerObsidianProtocolHandler(TRANSCRIPT_ACTION, (params) => {
      const target = parseTranscriptTarget(params.source || "", params.time || "");
      if (target) void this.seekToTranscriptSource(target.source, target.time);
    });

    // Reconcile saved media from vault notes
    this.addCommand({
      id: "reconcile-saved-media",
      name: "Reconcile saved media collection",
      icon: "refresh-cw",
      callback: async () => {
        await this.reconcileTimestampCollection();
        await this.refreshLibraryView();
      },
    });
    this.addCommand({
      id: "reconcile-subtitle-index",
      name: "Reconcile synced subtitle index",
      icon: "captions",
      callback: async () => {
        await this.reconcileSubtitleIndex();
      },
    });
    if (!Platform.isMobileApp) this.addCommand({
      id: "resolve-direct-url-with-ytdlp",
      name: "Resolve direct URL with yt-dlp",
      icon: "link",
      editorCallback: async (editor: Editor) => {
        const targetUrl = this.getTargetUrl(editor);
        if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
          new Notice("Select or open an HTTP video page link first.");
          return;
        }
        await this.resolveAndSaveDirectUrl(targetUrl);
        await this.refreshLibraryView();
      },
    });
    this.addCommand({
      id: "toggle-mobile-timestamp-rail",
      name: "Toggle mobile timestamp rail",
      icon: "panel-left-open",
      callback: async () => {
        await this.toggleMobileTimestampRail();
      },
    });
    this.addCommand({
      id: "toggle-mobile-timestamp-rail-edit-mode",
      name: "Toggle mobile timestamp rail edit mode",
      icon: "pencil",
      callback: async () => {
        await this.toggleMobileTimestampRailEditMode();
      },
    });
    this.addRibbonIcon("library", "Open Smart Media Library", () => {
      void this.activateLibraryView();
    });

    // timestamp code block processor
    this.registerMarkdownCodeBlockProcessor(
      "timestamp",
      (source: string, el: HTMLElement) => {
        const entries = this.extractTimestampEntriesFromSource(source);
        entries.forEach((entry) => {
          const div = el.createEl("div", { cls: "smn-timestamp-node" });
          const button = div.createEl("button", {
            cls: "smn-dynamic-btn smn-timestamp-node-btn",
          });
          this.renderTimestampButtonLabel(button, entry);
          button.setCssProps({
            "--smn-btn-bg": this.settings.timestampColor,
            "--smn-btn-color": this.settings.timestampTextColor,
          });
          button.addEventListener("click", () => this.seekToTimestamp(entry.seconds));
          const externalUrl = toExternalTimestampUrl(
            this.currentUrlKey || this.currentUrl || "",
            entry.seconds,
          );
          if (externalUrl) {
            button.title =
              "Seek in player. On mobile platform links open externally at this timestamp.";
          }
        });
      },
    );

    // timestamp-url code block processor
    this.registerMarkdownCodeBlockProcessor(
      "timestamp-url",
      (source: string, el: HTMLElement) => {
        const p = parseTimestampUrlBlock(source);
        const raw = p.url;
        const alias = p.alias;
        const resolved = this.resolveMediaUrl(raw);
        const podcast = !resolved && this.isPodcastUrl(raw);
        if (resolved || podcast || /^https?:\/\//i.test(raw)) {
          const path = resolved?.displayPath || raw;
          const label = alias || path;
          const button = el.createDiv().createEl("button", {
            cls: "smn-dynamic-btn smn-timestamp-url-btn",
            text: (podcast ? "🎙 " : "") + (label.length > 55 ? label.slice(0, 52) + "..." : label),
            title: alias ? alias + "\n" + path : path,
          });
          button.setCssProps({
            "--smn-btn-bg": this.settings.urlColor,
            "--smn-btn-color": this.settings.urlTextColor,
          });
          button.addEventListener("click", () => {
            if (podcast) {
              new PodcastModal(this.app, this, raw, this.editor).open();
              return;
            }
            void this.activateView(resolved?.playableUrl || raw, this.editor,
              resolved?.isVaultFile ? resolved.vaultFile : null,
              { alias, sourceUrl: raw, displayPath: path });
          });
        } else {
          if (this.editor) {
            this.editor.replaceSelection(
              this.editor.getSelection() + "\n" + ERRORS["INVALID_URL"],
            );
          }
        }
      },
    );

    registerVoice(this);
    registerBookReading(this);
    registerNoteAttachments(this);
    registerBookAnnotationAttachments(this);

    // Commands
    this.addCommand({
      id: "trigger-player",
      name: "Open media player (copy url or path and use hotkey)",
      icon: "play-circle",
      editorCallback: async (editor: Editor) => {
        const selected = editor.getSelection().trim();
        const parsedSel = parseTimestampUrlBlock(selected);
        const selectedUrl = parsedSel.url || selected;
        const selectedAlias = parsedSel.alias;
        const resolved = this.resolveMediaUrl(selectedUrl);
        if (resolved) {
          void this.activateView(
            resolved.playableUrl,
            editor,
            resolved.isVaultFile ? resolved.vaultFile : null,
            {
              alias: selectedAlias,
              sourceUrl: selectedUrl,
              displayPath: resolved.displayPath,
            },
          );
          if (this.settings.noteTitle) {
            editor.replaceSelection(
              "\n" +
                this.settings.noteTitle +
                "\n```timestamp-url\n" +
                (selectedAlias ? selectedAlias + " | " : "") +
                resolved.displayPath +
                "\n```\n",
            );
          } else {
            editor.replaceSelection(
              "```timestamp-url\n" +
                (selectedAlias ? selectedAlias + " | " : "") +
                resolved.displayPath +
                "\n```\n",
            );
          }
          this.editor = editor;
          void this.trackTimestamp(resolved.vaultFile?.path ?? resolved.playableUrl, {
            displayPath: resolved.displayPath,
            sourceLabel: resolved.isVaultFile ? "Vault" : resolved.isSystemFile ? "System" : "URL",
            title:
              selectedAlias ||
              resolved.displayPath.split("/").pop()?.replace(/\.[^.]+$/, "") ||
              resolved.displayPath,
          });
          void this.refreshLibraryView();
        } else if (this.isPodcastUrl(selectedUrl)) {
          this.editor = editor;
          new PodcastModal(this.app, this, selectedUrl, editor).open();
        } else if (/^https?:\/\//i.test(selectedUrl)) {
          void this.activateView(selectedUrl, editor, null, {
            alias: selectedAlias,
            sourceUrl: selectedUrl,
            displayPath: selectedUrl,
          });
          if (this.settings.noteTitle) {
            editor.replaceSelection(
              "\n" + this.settings.noteTitle +
              "\n```timestamp-url\n" + (selectedAlias || selectedUrl.split("/").pop()?.split("?")[0] || "Media") + " | " + selectedUrl + "\n```\n",
            );
          } else {
            editor.replaceSelection(
              "```timestamp-url\n" + (selectedAlias || selectedUrl.split("/").pop()?.split("?")[0] || "Media") + " | " + selectedUrl + "\n```\n",
            );
          }
          this.editor = editor;
          await this.trackTimestamp(selectedUrl, {
            displayPath: selectedUrl,
            sourceLabel: "URL",
            title: selectedAlias || selectedUrl.split("/").pop()?.split("?")[0] || selectedUrl,
          });
          await this.refreshLibraryView();
        } else {
          editor.replaceSelection(ERRORS["INVALID_URL"]);
        }
        editor.setCursor(editor.getCursor().line + 1);
      },
    });

    this.addCommand({
      id: "timestamp-insert",
      name: "Insert timestamp based on videos current play time",
      icon: "clock",
      editorCallback: (editor: Editor) => {
        if (!this.player) {
          editor.replaceSelection(ERRORS["NO_ACTIVE_VIDEO"]);
          return;
        }
        const time = formatSecondsAsTimestamp(
          Number(this.player.getCurrentTime().toFixed(2)),
        );
        let insertion = "```timestamp\n" + time + "\n```\n";
        if (
          this.settings.includeSubtitleWithTimestamp &&
          this.currentSubtitle
        ) {
          const subtitleLine = this.settings.timestampWithSubtitleTemplate
            .replace("{time}", time)
            .replace("{text}", this.currentSubtitle.text);
          insertion += subtitleLine.endsWith("\n")
            ? subtitleLine
            : subtitleLine + "\n";
        }
        editor.replaceSelection(insertion);
      },
    });

    this.addCommand({
      id: "timestamp-wrap-selection",
      name: "Convert selected time text to timestamp block",
      icon: "wand-sparkles",
      editorCallback: (editor: Editor) => {
        const selected = editor.getSelection();
        const block = buildTimestampBlockFromSelection(selected);
        if (!block) {
          new Notice("Select a time like 1:23, 01:23, or 1:02:03 first.");
          return;
        }
        editor.replaceSelection(block);
      },
    });

    this.addCommand({
      id: "pause-player",
      name: "Pause player",
      icon: "pause-circle",
      editorCallback: () => {
        if (this.player && this.setPlaying)
          this.setPlaying(!this.player.props.playing);
      },
    });

    this.addCommand({
      id: "seek-forward",
      name: "Seek Forward",
      icon: "skip-forward",
      editorCallback: () => {
        if (this.player)
          this.player.seekTo(
            this.player.getCurrentTime() +
              parseInt(this.settings.forwardSeek),
          );
      },
    });

    this.addCommand({
      id: "seek-backward",
      name: "Seek Backward",
      icon: "skip-back",
      editorCallback: () => {
        if (this.player)
          this.player.seekTo(
            this.player.getCurrentTime() -
              parseInt(this.settings.backwardsSeek),
          );
      },
    });

    this.addCommand({
      id: "open-sample-modal-complex",
      name: "Open local media file",
      icon: "folder-open",
      editorCallback: (editor: Editor) => {
        this.editor = editor;
        new LocalFileModal(this.app, this.activateView.bind(this), editor).open();
        return true;
      },
    });

    this.addCommand({
      id: "open-vault-media",
      name: "Open media from vault",
      icon: "folder-search",
      editorCallback: (editor: Editor) => {
        this.editor = editor;
        new VaultMediaModal(this.app, this).open();
        return true;
      },
    });

    this.addCommand({
      id: "open-media-library",
      name: "Open media library sidebar",
      icon: "library",
      callback: () => {
        void this.activateLibraryView();
      },
    });

    this.addCommand({
      id: "import-subtitle-file",
      name: "Import subtitle file for current media",
      icon: "captions",
      editorCallback: (editor: Editor) => {
        this.editor = editor;
        new SubtitleModal(this.app, this).open();
        return true;
      },
    });

    this.addCommand({
      id: "insert-current-subtitle-note",
      name: "Insert current subtitle with timestamp",
      icon: "message-square-plus",
      editorCallback: async (editor: Editor) => {
        this.editor = editor;
        if (!this.player) {
          editor.replaceSelection(ERRORS["NO_ACTIVE_VIDEO"]);
          return;
        }
        if (!this.currentSubtitle) {
          editor.replaceSelection(ERRORS["NO_ACTIVE_SUBTITLE"]);
          return;
        }
        const time = formatSecondsAsTimestamp(this.currentSubtitle.start);
        const note = this.settings.subtitleTemplate
          .replace("{time}", time)
          .replace("{text}", this.currentSubtitle.text);
        editor.replaceSelection(note.endsWith("\n") ? note : note + "\n");
      },
    });

    this.addCommand({
      id: "insert-subtitle-transcript",
      name: "Insert subtitle transcript",
      icon: "captions",
      editorCallback: (editor: Editor) => {
        new SubtitleTranscriptModal(this.app, this, editor).open();
      },
    });

    this.addCommand({
      id: "start-voice-recording",
      name: "Start voice recording",
      icon: "mic",
      editorCallback: async (editor: Editor) => {
        this.editor = editor;
        await this.startVoiceRecording();
      },
    });

    this.addCommand({
      id: "stop-voice-recording",
      name: "Stop voice recording and save note",
      icon: "square",
      editorCallback: async (editor: Editor) => {
        this.editor = editor;
        await this.stopVoiceRecording(editor);
      },
    });

    this.addCommand({
      id: "toggle-dictation",
      name: "Toggle dictation mode",
      icon: "ear",
      callback: () => {
        this.dictationMode = !this.dictationMode;
        if (!this.dictationMode) {
          this.stopDictationLoop();
        }
        const leaves = this.app.workspace.getLeavesOfType(VIDEO_VIEW);
        leaves.forEach((leaf) => {
          if (leaf.view instanceof VideoView && leaf.view.currentEphemeralState) {
            leaf.setEphemeralState({
              ...leaf.view.currentEphemeralState,
              dictationMode: this.dictationMode,
              dictationLoopCount: parseFloat(this.settings.dictationLoopCount) || 0,
              dictationLoopGap: parseFloat(this.settings.dictationLoopGap) || 0.5,
            });
          }
        });
        new Notice(
          this.dictationMode
            ? "Dictation mode ON — subtitles hidden, segment loops"
            : "Dictation mode OFF",
        );
      },
    });

    this.addCommand({
      id: "dictation-reveal",
      name: "Reveal dictation answer (compare with selected text)",
      icon: "eye",
      editorCallback: (editor: Editor) => {
        if (!this.dictationMode) {
          new Notice("Enable dictation mode first.");
          return;
        }
        if (!this.currentSubtitle) {
          new Notice("No active subtitle to compare.");
          return;
        }
        const selected = editor.getSelection().trim();
        if (!selected) {
          new Notice("Select your typed text in the editor first.");
          return;
        }
        const diff = compareDictation(selected, this.currentSubtitle.text);
        const result = formatDictationResult(diff, this.currentSubtitle.text);
        editor.replaceSelection(result);
        if (diff.allCorrect) {
          new Notice("Perfect! All words correct.");
        }
      },
    });

    this.addCommand({
      id: "dictation-prev-segment",
      name: "Dictation: Previous segment",
      icon: "step-back",
      callback: () => {
        if (!this.dictationMode || !this.player) return;
        const subs = this.settings.subtitleLibrary[this.currentUrlKey || ""] || [];
        if (!subs.length || !this.currentSubtitle) return;
        const idx = subs.findIndex((c: SubtitleCue) => c.start === this.currentSubtitle!.start);
        if (idx > 0) {
          this.player.seekTo(subs[idx - 1].start);
        }
      },
    });

    this.addCommand({
      id: "dictation-next-segment",
      name: "Dictation: Next segment",
      icon: "step-forward",
      callback: () => {
        if (!this.dictationMode || !this.player) return;
        const subs = this.settings.subtitleLibrary[this.currentUrlKey || ""] || [];
        if (!subs.length || !this.currentSubtitle) return;
        const idx = subs.findIndex((c: SubtitleCue) => c.start === this.currentSubtitle!.start);
        if (idx >= 0 && idx < subs.length - 1) {
          this.player.seekTo(subs[idx + 1].start);
        }
      },
    });

    this.addSettingTab(new TimestampPluginSettingTab(this.app, this));
  }

  onunload(): void {
    this.transcriptPlayback.dispose();
    this.stopDictationLoop();
    this.player = null;
    this.editor = null;
    this.setPlaying = null;
    this.currentUrl = null;
    this.currentUrlKey = null;
    this.currentMediaAlias = "";
    this.currentMediaSourceUrl = "";
    this.currentMediaDisplayPath = "";
    this.currentMediaVaultFile = null;
    this.clearMobileTimestampRail();
    this.currentSubtitle = null;
  }

  // ---- Dictation mode helpers ----
  stopDictationLoop(): void {
    this.dictationMode = false;
    if (this.dictationLoopTimer) {
      window.clearInterval(this.dictationLoopTimer);
      this.dictationLoopTimer = null;
    }
  }

  // ---- System file resolution ----
  async resolveSystemFilePath(systemPath: string): Promise<string | null> {
    try {
      const fs = this.getNodeFs();
      const path = this.getNodePath();
      if (!fs || !path) return null;
      const buffer = fs.readFileSync(systemPath);
      const ext = path.extname(systemPath).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg",
        ".wav": "audio/wav", ".flac": "audio/flac", ".opus": "audio/ogg",
        ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
        ".avi": "video/x-msvideo", ".mkv": "video/x-matroska",
        ".flv": "video/x-flv", ".ogv": "video/ogg", ".wmv": "video/x-ms-wmv",
        ".m4b": "audio/mp4",
      };
      const mime = mimeMap[ext] || "application/octet-stream";
      const blob = new Blob([new Uint8Array(buffer)], { type: mime });
      return URL.createObjectURL(blob);
    } catch {
      // fs not available
    }
    try {
      const normalized = systemPath.replace(/\\/g, "/");
      const fileUrl = "file:///" + encodeURI(normalized).replace(/#/g, "%23");
      const response = await requestUrl({
        url: fileUrl,
        method: "GET",
      });
      if (response.status >= 200 && response.status < 300) {
        const blob = new Blob([response.arrayBuffer]);
        return URL.createObjectURL(blob);
      }
    } catch {
      // fall through
    }
    return null;
  }

  // ---- Podcast detection ----
  isPodcastUrl(url: string): boolean {
    if (!url || !/^https?:\/\//i.test(url)) return false;
    if (isPlayableMedia(url)) return false;
    if (/\.(xml|rss)(\?.*)?$/i.test(url)) return true;
    if (/\/(feed|rss|podcast)\b/i.test(url)) return true;
    try {
      const host = new URL(url).hostname;
      if (
        /\bfeeds?\b|\brss\b|podcast|anchor\.fm|buzzsprout|simplecast|libsyn|spreaker|transistor\.fm|captivate\.fm|megaphone/i.test(
          host,
        )
      )
        return true;
    } catch {
      // not a URL
    }
    return false;
  }

  // ---- Subtitle management ----

  /** Generate a stable key for subtitle storage that won't change between sessions */
  getStableSubtitleKey(url: string, vaultFile?: TFile | null): string {
    // For vault files, use the vault path (stable across sessions)
    if (vaultFile?.path) {
      return "vault://" + vaultFile.path;
    }
    // For system files, the __system__: prefix is already stable
    if (url.startsWith("__system__:")) {
      return url;
    }
    // For blob URLs, we can't get a stable key without vaultFile — try to extract
    // a meaningful segment or fall back to the URL itself
    if (url.startsWith("blob:") || url.startsWith("app://")) {
      // These are session-specific; use as-is but they won't be stable
      // In practice, vaultFile should always be provided when calling from activateView
      return url;
    }
    // Web URLs are stable
    return url;
  }

  async getSubtitlesForUrl(
    url: string,
    vaultFile?: TFile | null,
  ): Promise<SubtitleCue[]> {
    const stableKey = this.getStableSubtitleKey(url, vaultFile);
    const aliasKeys = this.getSubtitleAliasKeys(url, vaultFile);

    // Try lookup by stable key first
    for (const key of aliasKeys) {
      const cached = this.settings.subtitleLibrary[key];
      if (cached && cached.length) {
        this.settings.subtitleLibrary[stableKey] = cached;
        return cached;
      }
    }

    // Fallback: try the raw url (backward compat)
    const legacyCached = this.settings.subtitleLibrary[url];
    if (legacyCached && legacyCached.length) return legacyCached;

    let mappedPath = "";
    for (const key of aliasKeys) {
      mappedPath = this.settings.subtitleFileMap[key];
      if (mappedPath) break;
    }
    if (mappedPath) {
      try {
        if (await this.app.vault.adapter.exists(mappedPath)) {
          const content = await this.app.vault.adapter.read(mappedPath);
      const cues = parseSubtitleFile(content);
          if (cues.length) {
            this.settings.subtitleLibrary[stableKey] = cues;
            return cues;
          }
        }
      } catch {
        // ignore
      }
    }
    return [];
  }

  getSubtitleAliasKeys(url: string, vaultFile?: TFile | null): string[] {
    const keys = new Set<string>();
    const add = (value?: string | null) => {
      const normalized = normalizeMediaCandidate(value || "");
      if (!normalized) return;
      keys.add(normalized);
      if (isYouTubeUrl(normalized)) keys.add(toYouTubeWatchUrl(normalized));
    };
    const addStable = (value?: string | null, file?: TFile | null) => {
      if (!value && !file) return;
      add(this.getStableSubtitleKey(value || "", file));
    };
    add(url);
    addStable(url, vaultFile);
    add(this.currentUrlKey);
    add(this.currentUrl);
    add(this.currentMediaSourceUrl);
    add(this.currentMediaDisplayPath);
    addStable(this.currentMediaSourceUrl);
    addStable(this.currentMediaDisplayPath);
    if (this.currentMediaVaultFile) {
      addStable(url, this.currentMediaVaultFile);
      addStable(this.currentMediaVaultFile.path, this.currentMediaVaultFile);
    }
    for (const [key, entry] of Object.entries(this.directUrlMap || {})) {
      if (!entry?.directUrl) continue;
      const directMatches =
        entry.directUrl === url ||
        entry.directUrl === this.currentUrl ||
        entry.directUrl === this.currentMediaSourceUrl;
      const originalMatches =
        key === url ||
        entry.originalUrl === url ||
        key === this.currentUrlKey ||
        entry.originalUrl === this.currentUrlKey;
      if (directMatches || originalMatches) {
        add(key);
        add(entry.originalUrl);
        add(entry.directUrl);
      }
    }
    return [...keys];
  }

  setCurrentSubtitle(subtitle: SubtitleCue | null): void {
    this.currentSubtitle = subtitle;
  }

  getTargetUrl(editor?: Editor): string | null {
    const selected = editor?.getSelection().trim() || "";
    if (selected) {
      const parsed = parseTimestampUrlBlock(selected);
      if (parsed.url && (isPlayableMedia(parsed.url) || /^https?:\/\//i.test(parsed.url))) {
        return parsed.url;
      }
      if (isPlayableMedia(selected)) return selected;
      const resolved = this.resolveMediaUrl(selected);
      if (resolved) return resolved.playableUrl;
    }
    return this.currentMediaSourceUrl || this.currentUrlKey || this.currentUrl;
  }

  getTargetAlias(editor?: Editor): string {
    const selected = editor?.getSelection().trim() || "";
    if (selected) {
      const parsed = parseTimestampUrlBlock(selected);
      if (parsed.alias) return parsed.alias;
    }
    if (this.currentMediaAlias) return this.currentMediaAlias;
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile?.basename) return activeFile.basename;
    return "";
  }

  // ---- URL resolution ----
  getTranscriptSource(editor: Editor): string {
    const selected = editor.getSelection().trim();
    if (selected) {
      const source = parseTimestampUrlBlock(selected).url;
      if (this.resolveMediaUrl(source) || /^https?:\/\//i.test(source) || source.startsWith("__system__:")) return source;
    }
    const text = editor.getValue().replace(/\r/g, "");
    const cursor = editor.getCursor("from");
    const offset = text.split("\n").slice(0, cursor.line).reduce((length, line) => length + line.length + 1, 0) + cursor.ch;
    const blocks: RegExpExecArray[] = [];
    const pattern = /^```timestamp-url[^\S\n]*\n([\s\S]*?)^```[^\S\n]*$/gm;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) blocks.push(match);
    const preceding = blocks.filter((block) => block.index < offset);
    const block = preceding[preceding.length - 1] || blocks[0];
    if (block) return parseTimestampUrlBlock(block[1]).url;
    if (this.currentMediaVaultFile) return this.currentMediaVaultFile.path;
    if (this.currentUrl?.startsWith("blob:") && !/^(?:__system__:|[a-z]:[\\/]|\/)/i.test(this.currentMediaSourceUrl)) return this.currentUrl;
    return this.currentMediaSourceUrl || this.currentUrlKey || "";
  }

  insertSubtitleTranscript(editor: Editor, content: string, fileName: string, source: string): boolean {
    if (/^(blob:|app:\/\/)/i.test(source)) {
      new Notice("Open this media from a vault file, a saved local path, or a web URL before inserting linked text.");
      return false;
    }
    const transcript = buildTranscriptBlock(parseSubtitleFile(content), source, fileName.replace(/\.[^.]+$/, ""));
    if (!transcript) {
      new Notice("No valid subtitle text was found. Choose an SRT or VTT file with valid time ranges.");
      return false;
    }
    editor.replaceSelection(`\n\n${transcript}\n\n`);
    new Notice("Subtitle transcript inserted. Click a sentence in reading mode to jump playback.");
    return true;
  }

  async saveTranscriptLayout(
    sourcePath: string, getSection: () => { lineStart: number; lineEnd: number } | null, original: string, updated: string,
  ): Promise<void> {
    const section = getSection();
    if (!section) throw new Error("Could not find the transcript block. Reopen the layout editor.");
    const view = this.app.workspace.getLeavesOfType("markdown").map((leaf) => leaf.view).find((view) =>
      view instanceof MarkdownView && view.file?.path === sourcePath && view.getMode() === "source") as MarkdownView | undefined;
    if (view) {
      const before = view.editor.getValue();
      const after = replaceTranscriptBlock(before, section, original, updated);
      let start = 0;
      while (start < before.length && start < after.length && before[start] === after[start]) start++;
      let beforeEnd = before.length;
      let afterEnd = after.length;
      while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) { beforeEnd--; afterEnd--; }
      if (before !== after) view.editor.replaceRange(after.slice(start, afterEnd), view.editor.offsetToPos(start), view.editor.offsetToPos(beforeEnd));
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(sourcePath);
    if (!(file instanceof TFile)) throw new Error("The note containing this transcript was moved or deleted.");
    await this.app.vault.process(file, (note) => replaceTranscriptBlock(note, section, original, updated));
  }

  async seekToTranscriptSource(source: string, seconds: number): Promise<void> {
    if (!source || !Number.isFinite(seconds) || seconds < 0) return;
    try {
      const path = source.startsWith("vault://") ? source.slice(8) : source;
      const file = this.app.vault.getAbstractFileByPath(path);
      const vaultFile = file instanceof TFile && MEDIA_EXTENSIONS.includes(file.extension.toLowerCase()) ? file : null;
      const isSystemPath = /^(?:[a-z]:[\\/]|\/)/i.test(source);
      const isVaultPath = source.startsWith("vault://") || !/^[a-z][a-z\d+.-]*:/i.test(source) && !isSystemPath;
      if (isVaultPath && !vaultFile) {
        new Notice("The vault media linked to this subtitle could not be found.");
        return;
      }
      const resolved = vaultFile
        ? { playableUrl: this.app.vault.getResourcePath(vaultFile), displayPath: vaultFile.path, vaultFile }
        : source.startsWith("__system__:") || isSystemPath
          ? { playableUrl: isSystemPath ? `__system__:${source}` : source, displayPath: isSystemPath ? source : source.slice(11), vaultFile: null }
          : this.resolveMediaUrl(source);
      if (!resolved && !/^https?:\/\//i.test(source)) {
        new Notice("The media linked to this subtitle could not be found.");
        return;
      }
      const sameSource = vaultFile
        ? this.currentMediaVaultFile?.path === vaultFile.path
        : [this.currentMediaSourceUrl, this.currentUrlKey, this.currentUrl, this.currentMediaDisplayPath].includes(source);
      if (sameSource && this.player && this.app.workspace.getLeavesOfType(VIDEO_VIEW).length) {
        this.seekToTimestamp(seconds);
        return;
      }
      await this.activateView(resolved?.playableUrl || source, null, vaultFile, {
        sourceUrl: vaultFile?.path || source,
        displayPath: resolved?.displayPath || source,
        startTime: seconds,
      });
    } catch (error) {
      console.error("Smart Media Notes: subtitle jump failed", error);
      new Notice("Could not open the media linked to this subtitle.");
    }
  }

  resolveMediaUrl(text: string): ResolvedMedia | null {
    if (!text || typeof text !== "string") return null;
    let trimmed = normalizeMediaCandidate(text);
    if (!trimmed) return null;
    if (
      /^([a-zA-Z]:\\|\/)/.test(trimmed) &&
      MEDIA_EXTENSIONS.some(function(ext: string) {
        return trimmed.toLowerCase().endsWith("." + ext);
      })
    ) {
      return {
        playableUrl: "__system__:" + trimmed,
        displayPath: trimmed,
        isVaultFile: false,
        isSystemFile: true,
      };
    }
    // Bare filenames pass isPlayableMedia too, but need a device-specific resource URL.
    const path = vaultMediaPath(trimmed);
    const file = path && this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      try {
        const resourceUrl = this.app.vault.getResourcePath(file);
        return {
          playableUrl: resourceUrl,
          displayPath: file.path,
          isVaultFile: true,
          vaultFile: file,
        };
      } catch {
        return null;
      }
    }
    if (isPlayableMedia(trimmed)) {
      return { playableUrl: trimmed, displayPath: trimmed, isVaultFile: false };
    }
    return null;
  }

  // ---- Playlist ----
  buildPlaylist(vaultFile: TFile): { files: TFile[]; currentIndex: number } | null {
    if (!vaultFile?.parent) return null;
    const siblings = vaultFile.parent.children
      .filter(
        (f): f is TFile =>
          f instanceof TFile &&
          MEDIA_EXTENSIONS.includes(f.extension.toLowerCase()),
      )
      .sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true }),
      );
    if (siblings.length <= 1) return null;
    const index = siblings.findIndex((f) => f.path === vaultFile.path);
    return { files: siblings, currentIndex: index >= 0 ? index : 0 };
  }

  // ---- Subtitle import ----
  getSubtitleStorageFolderCandidates(): string[] {
    return [
      this.settings.subtitleStorageFolder || "",
      DEFAULT_SETTINGS.subtitleStorageFolder || "",
      "Attachments/Subtitles",
      "Subtitles",
    ].filter((folder, index, folders) => folder && folders.indexOf(folder) === index)
      .map((folder) => normalizePath(folder));
  }

  getVaultSyncFileCandidatePaths(fileName: string, folderPaths: string[]): string[] {
    const candidates = new Set<string>();
    folderPaths
      .map((folder) => normalizePath(`${folder}/${fileName}`))
      .forEach((path) => candidates.add(path));
    this.app.vault.getFiles()
      .filter((file) => file.name === fileName)
      .forEach((file) => candidates.add(normalizePath(file.path)));
    return [...candidates];
  }

  getSubtitleIndexPath(): string {
    return normalizePath(`${this.settings.subtitleStorageFolder || "Subtitles"}/smart-media-notes-subtitles.json`);
  }

  getSubtitleIndexCandidatePaths(): string[] {
    return this.getVaultSyncFileCandidatePaths(
      "smart-media-notes-subtitles.json",
      this.getSubtitleStorageFolderCandidates(),
    );
  }

  async loadSubtitleIndexFromVault(): Promise<void> {
    for (const indexPath of this.getSubtitleIndexCandidatePaths()) {
      try {
        if (!(await this.app.vault.adapter.exists(indexPath))) continue;
        const raw = await this.app.vault.adapter.read(indexPath);
        const data = JSON.parse(raw) as Partial<SubtitleIndexData>;
        if (!data.subtitleFileMap || typeof data.subtitleFileMap !== "object") continue;
        this.settings.subtitleFileMap = {
          ...data.subtitleFileMap,
          ...(this.settings.subtitleFileMap || {}),
        };
      } catch {
        // Ignore invalid sync index files and continue with local mappings.
      }
    }
  }

  async saveSubtitleIndexToVault(): Promise<void> {
    const data: SubtitleIndexData = {
      version: 1,
      subtitleFileMap: this.settings.subtitleFileMap || {},
    };
    const serialized = JSON.stringify(data, null, 2);
    const candidatePaths = this.getSubtitleIndexCandidatePaths();
    const primaryFolder = await this.ensureFolder(this.settings.subtitleStorageFolder);
    const primaryPath = normalizePath(`${primaryFolder}/smart-media-notes-subtitles.json`);

    await this.app.vault.adapter.write(primaryPath, serialized);

    for (const indexPath of candidatePaths) {
      if (indexPath === primaryPath) continue;
      if (await this.app.vault.adapter.exists(indexPath)) {
        await this.app.vault.adapter.write(indexPath, serialized);
      }
    }
  }

  getDirectUrlMapPath(): string {
    return normalizePath(`${this.settings.subtitleStorageFolder || "Subtitles"}/smart-media-notes-direct-url-map.json`);
  }

  getDirectUrlMapCandidatePaths(): string[] {
    return this.getVaultSyncFileCandidatePaths(
      "smart-media-notes-direct-url-map.json",
      this.getSubtitleStorageFolderCandidates(),
    );
  }

  getDirectUrlKey(url: string): string {
    return isYouTubeUrl(url) ? toYouTubeWatchUrl(url) : normalizeMediaCandidate(url);
  }

  async cleanupLegacyDirectUrlFiles(): Promise<void> {
    const legacyPaths = this.getVaultSyncFileCandidatePaths(
      "smart-media-notes-youtube-direct.json",
      this.getSubtitleStorageFolderCandidates(),
    );
    for (const legacyPath of legacyPaths) {
      try {
        if (await this.app.vault.adapter.exists(legacyPath)) {
          await this.app.vault.adapter.remove(legacyPath);
        }
      } catch {
        // Ignore cleanup failures and keep the new unified map working.
      }
    }
  }

  private isDirectEntryInvalid(entry?: DirectUrlEntry | null): boolean {
    return !!entry?.invalidatedAt;
  }

  private getDirectEntryRank(sourceKey: string, entry?: DirectUrlEntry | null): number {
    if (!entry?.directUrl) return -100;
    if (this.isDirectEntryInvalid(entry)) return -50;
    if (playbackTracks(entry).expiresAt <= Date.now()) return -40;
    if (this.isUnsupportedDirectUrlForSource(sourceKey, entry.directUrl)) return -20;
    if (this.isAudioOnlyDirectEntry(entry)) return -10;

    let score = 0;
    if (entry.mediaKind === "video") score += 50;
    if (entry.mediaKind === "hls") score += 10;
    if (entry.mediaKind === "audio") score -= 10;

    if (!this.isLikelyHlsDirectUrl(entry.directUrl)) score += 20;
    if (/mime=video%2F|mime=video\//i.test(entry.directUrl)) score += 15;
    if (/\.(mp4|webm|mkv|mov)(?:[/?#]|$)/i.test(entry.directUrl)) score += 10;
    if (/\b(vcodec|itag|clen|dur)=/i.test(entry.directUrl)) score += 5;

    return score;
  }

  private pickBetterDirectUrlEntry(
    sourceKey: string,
    current?: DirectUrlEntry | null,
    incoming?: DirectUrlEntry | null,
  ): DirectUrlEntry | null {
    if (!incoming?.directUrl) return current || null;
    if (!current?.directUrl) return incoming;

    const currentRank = this.getDirectEntryRank(sourceKey, current);
    const incomingRank = this.getDirectEntryRank(sourceKey, incoming);
    if (incomingRank !== currentRank && Math.min(incomingRank, currentRank) < 0) {
      return incomingRank > currentRank ? incoming : current;
    }

    const currentResolvedAt = current.resolvedAt || 0;
    const incomingResolvedAt = incoming.resolvedAt || 0;
    if (incomingResolvedAt !== currentResolvedAt) {
      return incomingResolvedAt > currentResolvedAt ? incoming : current;
    }

    if (incomingRank !== currentRank) return incomingRank > currentRank ? incoming : current;
    const currentExpiresAt = playbackTracks(current).expiresAt || 0;
    const incomingExpiresAt = playbackTracks(incoming).expiresAt || 0;
    if (incomingExpiresAt !== currentExpiresAt) {
      return incomingExpiresAt > currentExpiresAt ? incoming : current;
    }

    return current;
  }

  async loadDirectUrlMapFromVault(): Promise<void> {
    try {
      const nextMap: Record<string, DirectUrlEntry> = {};
      let shouldResave = false;
      for (const mapPath of this.getDirectUrlMapCandidatePaths()) {
        if (!(await this.app.vault.adapter.exists(mapPath))) continue;
        const raw = await this.app.vault.adapter.read(mapPath);
        const data = JSON.parse(raw) as Partial<DirectUrlMapData>;
        if (data.entries && typeof data.entries === "object") {
          Object.entries(data.entries).forEach(([key, entry]) => {
            const best = this.pickBetterDirectUrlEntry(key, nextMap[key], entry);
            if (best && best !== nextMap[key]) nextMap[key] = best;
          });
        }
      }
      Object.entries(this.directUrlMap).forEach(([key, entry]) => {
        const best = this.pickBetterDirectUrlEntry(key, nextMap[key], entry);
        if (best && best !== nextMap[key]) nextMap[key] = best;
      });
      shouldResave = this.getDirectUrlMapCandidatePaths().length > 1;
      this.directUrlMap = nextMap;
      if (shouldResave && Object.keys(nextMap).length) {
        await this.saveDirectUrlMapToVault();
      }
      await this.cleanupLegacyDirectUrlFiles();
    } catch {
      this.directUrlMap = {};
    }
  }

  async saveDirectUrlMapToVault(): Promise<void> {
    const folder = await this.ensureFolder(this.settings.subtitleStorageFolder);
    const mapPath = normalizePath(`${folder}/smart-media-notes-direct-url-map.json`);
    const data: DirectUrlMapData = {
      version: 1,
      entries: this.directUrlMap,
    };
    const serialized = JSON.stringify(data, null, 2);
    const candidatePaths = this.getDirectUrlMapCandidatePaths();

    await this.app.vault.adapter.write(mapPath, serialized);

    for (const candidatePath of candidatePaths) {
      if (candidatePath === mapPath) continue;
      if (await this.app.vault.adapter.exists(candidatePath)) {
        await this.app.vault.adapter.write(candidatePath, serialized);
      }
    }

    await this.cleanupLegacyDirectUrlFiles();
  }

  getDirectUrlExpiry(directUrl: string): number {
    return linkExpiry(directUrl);
  }

  private isLikelyHlsDirectUrl(value?: string): boolean {
    if (!value) return false;
    return /\.m3u8(?:[/?#]|$)/i.test(value) ||
      /\/manifest\/hls_|\/hls_playlist\/|playlist\/index\.m3u8/i.test(value);
  }

  private isUnsupportedDirectUrlForSource(sourceUrl: string, directUrl: string): boolean {
    // YouTube HLS manifests do not allow app://obsidian.md CORS access.
    // Use ready-to-play HTTP files (combined or a video/audio pair), not HLS.
    return isYouTubeUrl(sourceUrl) && this.isLikelyHlsDirectUrl(directUrl);
  }

  private isLikelyAudioDirectUrl(value?: string): boolean {
    if (!value) return false;
    return /\.(m4a|mp3|aac|ogg|oga|opus|wav|flac)(?:[/?#]|$)/i.test(value);
  }

  private isAudioOnlyDirectEntry(entry: DirectUrlEntry): boolean {
    if (entry.trackMode === "audio") return false;
    return entry.mediaKind === "audio" ||
      (!entry.mediaKind && this.isLikelyAudioDirectUrl(entry.directUrl));
  }

  private getDirectUrlEntry(url: string, ...aliases: Array<string | null | undefined>): DirectUrlEntry | null {
    const keys = this.getDirectUrlLookupKeys(url, ...aliases);
    return keys.map((key) => this.directUrlMap[key]).find((item) => item?.directUrl) || null;
  }

  async invalidateDirectUrl(
    url: string,
    aliases: Array<string | null | undefined> = [],
    reason?: string,
    failed?: DirectUrlEntry,
  ): Promise<void> {
    const keys = this.getDirectUrlLookupKeys(url, ...aliases);
    let changed = false;
    keys.forEach((key) => {
      const entry = this.directUrlMap[key];
      if (!entry?.directUrl) return;
      if (failed && (entry.directUrl !== failed.directUrl || entry.audioUrl !== failed.audioUrl ||
          entry.resolvedAt !== failed.resolvedAt || entry.trackMode !== failed.trackMode)) return;
      entry.invalidatedAt = Date.now();
      entry.invalidReason = reason || "Playback failed in this Obsidian environment.";
      changed = true;
    });
    if (changed) await this.saveDirectUrlMapToVault();
  }

  getDirectUrlLookupKeys(...urls: Array<string | null | undefined>): string[] {
    const keys = new Set<string>();
    urls.forEach((url) => {
      const normalized = normalizeMediaCandidate(url || "");
      if (!normalized) return;
      keys.add(normalized);
      keys.add(this.getDirectUrlKey(normalized));
      if (isYouTubeUrl(normalized)) keys.add(toYouTubeWatchUrl(normalized));
    });
    return [...keys];
  }

  getValidDirectUrl(url: string, ...aliases: Array<string | null | undefined>): string {
    const entry = this.getDirectUrlEntry(url, ...aliases);
    if (!entry?.directUrl) return "";
    const { url: primary, companion, expiresAt } = playbackTracks(entry);
    if (this.isUnsupportedDirectUrlForSource(url, primary)) return "";
    if (this.isAudioOnlyDirectEntry(entry) && !isAudioFile(url)) return "";
    if (entry.invalidatedAt) return "";
    if (expiresAt <= Date.now()) return "";
    if (![primary, companion].every(link => !link || /^https?:\/\//i.test(link))) return "";
    return primary;
  }

  getTrackMode(url: string): TrackMode | undefined {
    const entry = this.getDirectUrlEntry(url);
    return entry?.audioUrl ? entry.trackMode ?? 'both' : undefined;
  }

  async selectTrackMode(url: string, mode: TrackMode): Promise<void> {
    const key = this.getDirectUrlLookupKeys(url).find(k => this.directUrlMap[k]?.audioUrl);
    if (!key || !Object.prototype.hasOwnProperty.call(trackModes, mode)) throw Error('Refresh the tracks on desktop.');
    const previous = this.directUrlMap[key];
    const next = { ...previous, trackMode: mode, invalidatedAt: undefined, invalidReason: undefined };
    if (playbackTracks(next).expiresAt <= Date.now()) throw Error('Track expired. Refresh on desktop.');
    this.directUrlMap[key] = next;
    try { await this.saveDirectUrlMapToVault(); }
    catch (error) { this.directUrlMap[key] = previous; throw error; }
  }

  getDirectUrlStatus(url: string, ...aliases: Array<string | null | undefined>): { state: "ready" | "expired" | "missing"; label: string } {
    const entry = this.getDirectUrlEntry(url, ...aliases);
    if (!entry?.directUrl) return { state: "missing", label: "Direct URL not resolved" };
    if (playbackTracks(entry).expiresAt <= Date.now()) return { state: "expired", label: "Direct URLs expired; resolve again on desktop" };
    if (this.isUnsupportedDirectUrlForSource(url, entry.directUrl)) {
      return {
        state: "expired",
        label: "Cached direct URL is YouTube HLS and cannot play in Obsidian",
      };
    }
    if (this.isAudioOnlyDirectEntry(entry) && !isAudioFile(url)) {
      return {
        state: "expired",
        label: "Cached direct URL is audio-only; refresh to resolve a video stream",
      };
    }
    if (entry.invalidatedAt) {
      return {
        state: "expired",
        label: entry.invalidReason || "Direct URL marked invalid after playback failure",
      };
    }
    const mode = this.getTrackMode(url);
    return { state: "ready", label: mode ? trackModes[mode] : entry.format?.label || "Direct URL ready" };
  }

  getDirectFormats(url: string) {
    const key = this.getDirectUrlKey(url);
    const menu = this.directFormats?.get(key);
    const entry = this.directUrlMap[key];
    if (!menu || !entry) return null;
    const now = Date.now();
    const audio = menu.audio.filter(item => item.expires > now);
    const videos = menu.videos.filter(item => item.expires > now && (item.kind !== 'split' || audio.length));
    if (!videos.length) {
      this.directFormats.delete(key);
      return null;
    }
    const selected = videos.findIndex(item => item.url === entry.directUrl);
    const sound = audio.findIndex(item => item.url === entry.audioUrl);
    return { videos, audio, selected, sound };
  }

  async selectDirectFormat(url: string, video: string, audio?: string): Promise<void> {
    const menu = this.getDirectFormats(url);
    const selection = menu && chooseFormat(menu, menu.videos.findIndex(item => item.url === video),
      audio ? menu.audio.findIndex(item => item.url === audio) : 0);
    if (!selection) throw new Error('Refresh the formats and try again.');
    const current = this.directUrlMap[this.getDirectUrlKey(url)];
    await this.saveDirectUrlCandidate(url, selection.candidate,
      { title: current.title, extractor: current.extractor }, selection);
  }
  private async runYtdlpJson(
    childProcess: NodeChildProcess,
    executable: string,
    args: string[],
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      childProcess.execFile(
        executable,
        args,
        { timeout: 60000, maxBuffer: 30 * 1024 * 1024, windowsHide: true },
        (error, out, err) => {
          if (error) {
            reject(new Error(err || String(error)));
            return;
          }
          resolve(out);
        },
      );
    });
  }

  private isYtdlpFormatUnavailable(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /requested format is not available|format not available|no video formats found/i.test(message);
  }

  async resolveAndSaveDirectUrl(url: string): Promise<void> {
    if (Platform.isMobileApp) {
      new Notice("Direct URL resolving is only available on desktop.");
      return;
    }
    const key = this.getDirectUrlKey(url);
    const pending = this.directUrlResolutions ||= new Map();
    if (pending.has(key)) return pending.get(key);
    const task = this.resolveWithYtdlp(url);
    pending.set(key, task);
    try { await task; } finally { pending.delete(key); }
  }

  private async saveDirectUrlCandidate(
    url: string, candidate: DirectUrlCandidate,
    info: { title?: string; extractor?: string; expiresAt?: number },
    selection: NonNullable<ReturnType<typeof chooseFormat>>,
  ): Promise<void> {
    const key = this.getDirectUrlKey(url), previous = this.directUrlMap[key];
    const videoExpiresAt = Math.min(this.getDirectUrlExpiry(candidate.url), info.expiresAt || Infinity);
    const audioExpiresAt = candidate.audioUrl ? Math.min(this.getDirectUrlExpiry(candidate.audioUrl), info.expiresAt || Infinity) : undefined;
    this.directUrlMap[key] = {
      originalUrl: key, directUrl: candidate.url, audioUrl: candidate.audioUrl,
      format: { videoId: selection.videoId, audioId: selection.audioId, label: selection.label },
      title: info.title, extractor: info.extractor, mediaKind: candidate.mediaKind,
      resolvedAt: Date.now(),
      trackMode: candidate.audioUrl ? previous?.trackMode ?? 'both' : candidate.mediaKind === 'audio' ? 'audio' : undefined,
      videoExpiresAt, audioExpiresAt, expiresAt: Math.min(videoExpiresAt, audioExpiresAt ?? Infinity),
    };
    try { await this.saveDirectUrlMapToVault(); }
    catch (error) {
      if (previous) this.directUrlMap[key] = previous;
      else delete this.directUrlMap[key];
      throw error;
    }
    new Notice(candidate.audioUrl ? "Video and audio links saved." : "Direct link saved.");
  }

  private async resolveWithYtdlp(url: string): Promise<void> {
    const childProcess = this.getNodeChildProcess();
    if (!childProcess?.execFile) {
      new Notice("Node child_process is unavailable in this Obsidian environment.");
      return;
    }
    const executable = this.settings.ytdlpPath || "yt-dlp";
    const site = ytdlpSite(url);
    const recommended = this.settings.ytdlpSitePreferences?.[site] === true;
    const args = [...ytdlpArgs(site, this.settings.ytdlpQuality, recommended), url];
    let preferSelectedPair = recommended && (site === 'youtube' || site === 'bilibili');
    new Notice("Resolving direct URL with yt-dlp...");
    let stdout = "";
    try {
      stdout = await this.runYtdlpJson(childProcess, executable, args);
    } catch (error) {
      if (!this.isYtdlpFormatUnavailable(error)) {
        new Notice(extractionFailure(error));
        return;
      }
      new Notice("Requested yt-dlp format was unavailable. Retrying with automatic format discovery...");
      preferSelectedPair = false;
      try {
        stdout = await this.runYtdlpJson(childProcess, executable, [...YTDLP_BASE_ARGS, url]);
      } catch (fallbackError) {
        new Notice(extractionFailure(fallbackError));
        return;
      }
    }
    if (!stdout) return;
    try {
      const info = JSON.parse(stdout) as StreamInfo;
      const menu = formatMenu(info, url, this.settings.ytdlpQuality, preferSelectedPair, true);
      const key = this.getDirectUrlKey(url);
      const saved = this.directUrlMap?.[key]?.format;
      const index = saved?.videoId ? menu.videos.findIndex(item => item.id === saved.videoId) : -1;
      const sound = saved?.audioId ? menu.audio.findIndex(item => item.id === saved.audioId) : -1;
      const selection = chooseFormat(menu, Math.max(0, index), Math.max(0, sound));
      if (!selection) {
        const message = isYouTubeUrl(url)
          ? "No compatible single stream or HTTP video/audio pair was found. Update yt-dlp and its JavaScript runtime, or use the original page player."
          : "yt-dlp resolved this page, but did not find a browser-playable video URL. This site may expose audio-only, separated audio/video streams, headers, or cookies.";
        new Notice(message);
        return;
      }
      await this.saveDirectUrlCandidate(url, selection.candidate, info, selection);
      const menus = this.directFormats ||= new Map<string, FormatMenu>();
      menus.delete(key);
      menus.set(key, menu);
      if (menus.size > 40) menus.delete(menus.keys().next().value!);
    } catch {
      new Notice("Could not read or save yt-dlp formats.");
    }
  }

  collectSubtitleKeysForMedia(rawUrl: string): string[] {
    const keys = new Set<string>();
    const add = (value?: string | null) => {
      if (value) keys.add(value);
    };
    this.getSubtitleAliasKeys(rawUrl).forEach((key) => add(key));
    const resolved = this.resolveMediaUrl(rawUrl);
    if (resolved) {
      add(resolved.displayPath);
      add(resolved.playableUrl);
      add(this.getStableSubtitleKey(resolved.playableUrl, resolved.vaultFile || null));
      add(this.getStableSubtitleKey(resolved.displayPath, resolved.vaultFile || null));
    }
    return [...keys];
  }

  getSubtitlePathForMedia(rawUrl: string): string {
    const map = this.settings.subtitleFileMap || {};
    for (const key of this.collectSubtitleKeysForMedia(rawUrl)) {
      if (map[key]) return map[key];
    }
    return "";
  }

  private async collectSubtitleReferenceIndex(): Promise<SubtitleReferenceIndex> {
    const keys = new Set<string>();
    const labelsByKey = new Map<string, Set<string>>();
    const addMedia = (rawUrl: string, label?: string) => {
      if (!rawUrl) return;
      const resolved = this.resolveMediaUrl(rawUrl);
      const displayLabel =
        label ||
        resolved?.displayPath?.split("/").pop()?.replace(/\.[^.]+$/, "") ||
        rawUrl;
      this.collectSubtitleKeysForMedia(rawUrl).forEach((key) => {
        keys.add(key);
        if (!labelsByKey.has(key)) labelsByKey.set(key, new Set<string>());
        labelsByKey.get(key)?.add(displayLabel);
      });
    };

    for (const file of this.app.vault.getMarkdownFiles()) {
      try {
        const content = await this.app.vault.read(file);
        const regex = /```timestamp-url\n([\s\S]*?)\n```/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(content)) !== null) {
          const parsed = parseTimestampUrlBlock(match[1].trim());
          addMedia(parsed.url, parsed.alias || file.basename);
        }
      } catch {
        // Ignore unreadable notes.
      }
    }

    for (const entry of this.settings.timestampCollection || []) {
      addMedia(entry.displayPath || entry.url, entry.title || entry.displayPath || entry.url);
      addMedia(entry.url, entry.title || entry.displayPath || entry.url);
    }

    return { keys, labelsByKey };
  }

  async getSubtitleLibraryItems(): Promise<SubtitleLibraryItem[]> {
    await this.loadSubtitleIndexFromVault();
    const referenceIndex = await this.collectSubtitleReferenceIndex();
    const pathToKeys = new Map<string, Set<string>>();
    const allPaths = new Set<string>();

    for (const [key, path] of Object.entries(this.settings.subtitleFileMap || {})) {
      if (!path) continue;
      const normalized = normalizePath(path);
      allPaths.add(normalized);
      if (!pathToKeys.has(normalized)) pathToKeys.set(normalized, new Set<string>());
      pathToKeys.get(normalized)?.add(key);
    }

    const folders = this.getSubtitleStorageFolderCandidates();
    for (const file of this.app.vault.getFiles()) {
      const ext = file.extension.toLowerCase();
      if (ext !== "srt" && ext !== "vtt") continue;
      const inSubtitleFolder = folders.some((folder) =>
        file.path === folder || file.path.startsWith(folder + "/"),
      );
      if (inSubtitleFolder) allPaths.add(file.path);
    }

    const items: SubtitleLibraryItem[] = [];
    for (const path of [...allPaths].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      const mappedKeys = [...(pathToKeys.get(path) || new Set<string>())];
      const exists = await this.app.vault.adapter.exists(path);
      const activeKeys = mappedKeys.filter((key) => referenceIndex.keys.has(key));
      const labels = [...new Set(activeKeys.flatMap((key) => [...(referenceIndex.labelsByKey.get(key) || [])]))];
      const status: SubtitleLibraryItem["status"] = exists
        ? activeKeys.length
          ? "linked"
          : "unused"
        : "missing";
      items.push({ path, exists, status, mappedKeys, activeKeys, labels });
    }
    return items;
  }

  async deleteSubtitleLibraryItem(path: string): Promise<void> {
    const normalized = normalizePath(path);
    const file = this.app.vault.getAbstractFileByPath(normalized);
    if (file) {
      await this.app.vault.delete(file, true);
    } else if (await this.app.vault.adapter.exists(normalized)) {
      await this.app.vault.adapter.remove(normalized);
    }

    for (const [key, mappedPath] of Object.entries(this.settings.subtitleFileMap || {})) {
      if (normalizePath(mappedPath) === normalized) delete this.settings.subtitleFileMap[key];
    }
    this.settings.subtitleLibrary = {};
    await this.saveSubtitleIndexToVault();
    await this.saveSettings();
  }

  async reconcileSubtitleIndex(): Promise<void> {
    await this.loadSubtitleIndexFromVault();
    const referenceIndex = await this.collectSubtitleReferenceIndex();

    const nextMap: Record<string, string> = {};
    let kept = 0;
    let removed = 0;
    for (const [key, path] of Object.entries(this.settings.subtitleFileMap || {})) {
      const exists = await this.app.vault.adapter.exists(path);
      if (exists && referenceIndex.keys.has(key)) {
        nextMap[key] = path;
        kept++;
      } else {
        removed++;
      }
    }
    this.settings.subtitleFileMap = nextMap;
    this.settings.subtitleLibrary = {};
    await this.saveSubtitleIndexToVault();
    await this.saveSettings();
    new Notice(`Subtitle index reconciled: ${kept} mappings kept, ${removed} stale mappings removed.`);
  }

  async importSubtitlesForUrl(url: string, file: Pick<File, "name" | "text">): Promise<void> {
    return this.importSubtitlesForMedia(url, file);
  }

  async importSubtitlesForMedia(
    url: string,
    file: Pick<File, "name" | "text">,
    mediaContext?: {
      alias?: string;
      sourceUrl?: string;
      displayPath?: string;
      vaultFile?: TFile | null;
    },
  ): Promise<void> {
    const content = await file.text();
      const cues = parseSubtitleFile(content);
    if (!cues.length) {
      new Notice("No subtitle cues were detected in that file.");
      return;
    }
    const contextVaultFile = mediaContext?.vaultFile ?? this.currentMediaVaultFile;
    const sourceUrl = mediaContext?.sourceUrl || this.currentMediaSourceUrl || "";
    const displayPath = mediaContext?.displayPath || this.currentMediaDisplayPath || "";
    const stableKey = this.getStableSubtitleKey(url, contextVaultFile);
    this.settings.subtitleLibrary[stableKey] = cues;
    const aliasKeys = [
      ...this.getSubtitleAliasKeys(url, contextVaultFile),
      ...this.getSubtitleAliasKeys(sourceUrl, contextVaultFile),
      ...this.getSubtitleAliasKeys(displayPath, contextVaultFile),
    ].filter((key, index, keys) => key && key !== stableKey && keys.indexOf(key) === index);
    aliasKeys.forEach((key) => {
      this.settings.subtitleLibrary[key] = cues;
    });
    const folder = await this.ensureFolder(this.settings.subtitleStorageFolder);
    const alias = mediaContext?.alias || this.getTargetAlias(this.editor || undefined);
    const readableTarget = alias || displayPath || sourceUrl || stableKey;
    const safeName = urlToReadableSubtitleName(readableTarget, file.name, stableKey);
    const ext = file.name.toLowerCase().endsWith(".vtt") ? ".vtt" : ".srt";
    const subtitlePath = normalizePath(`${folder}/${safeName}${ext}`);
    await this.app.vault.adapter.write(subtitlePath, content);
    this.settings.subtitleFileMap[stableKey] = subtitlePath;
    aliasKeys.forEach((key) => {
      this.settings.subtitleFileMap[key] = subtitlePath;
    });
    await this.saveSubtitleIndexToVault();
    await this.saveSettings();
    // Update all open video views with the new subtitles
    const leaves = this.app.workspace.getLeavesOfType(VIDEO_VIEW);
    leaves.forEach((leaf) => {
      if (
        leaf.view instanceof VideoView &&
        leaf.view.currentEphemeralState
      ) {
        leaf.setEphemeralState({
          ...leaf.view.currentEphemeralState,
          subtitles: cues,
        });
      }
    });
    new Notice(`Imported ${cues.length} subtitle lines. Saved to ${subtitlePath}`);
  }

  // ---- RSS parsing ----
  parseRssSubscriptions(input: string): Array<{ title: string; url: string }> {
    return (input || "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const parts = line.split("|");
        if (parts.length >= 2) {
          const title = parts.slice(0, -1).join("|").trim();
          const url = parts[parts.length - 1].trim();
          return { title, url };
        }
        return { title: "", url: line };
      })
      .filter((feed) => feed.url);
  }

  stringifyRssSubscriptions(): string {
    return (this.settings.rssSubscriptions || [])
      .map((feed) => {
        if (typeof feed === "string") return feed;
        return feed.title ? `${feed.title} | ${feed.url}` : feed.url;
      })
      .join("\n");
  }

  private cleanFeedText(value: string | null | undefined): string {
    return (value || "")
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  private getFeedElements(parent: Document | Element, tagNames: string[]): Element[] {
    const elements: Element[] = [];
    const seen = new Set<Element>();
    const wanted = new Set(tagNames.map((tagName) => tagName.toLowerCase()));
    const wantedLocal = new Set(
      tagNames.map((tagName) => tagName.split(":").pop()!.toLowerCase()),
    );

    tagNames.forEach((tagName) => {
      Array.from(parent.getElementsByTagName(tagName)).forEach((element) => {
        if (!seen.has(element)) {
          seen.add(element);
          elements.push(element);
        }
      });
    });

    if (elements.length) return elements;

    Array.from(parent.getElementsByTagName("*")).forEach((element) => {
      const tagName = element.tagName.toLowerCase();
      const localName = (element.localName || "").toLowerCase();
      if (
        !seen.has(element) &&
        (wanted.has(tagName) || wantedLocal.has(localName))
      ) {
        seen.add(element);
        elements.push(element);
      }
    });

    return elements;
  }

  private getFeedElementText(parent: Document | Element, tagNames: string[]): string {
    const element = this.getFeedElements(parent, tagNames)[0];
    return this.cleanFeedText(element?.textContent || "");
  }

  private getFeedElementAttribute(
    parent: Document | Element,
    tagNames: string[],
    attribute: string,
  ): string {
    for (const element of this.getFeedElements(parent, tagNames)) {
      const value = element.getAttribute(attribute);
      if (value) return value.trim();
    }
    return "";
  }

  private formatFeedDuration(rawDuration: string | null | undefined): string {
    const raw = this.cleanFeedText(rawDuration);
    if (!raw) return "";
    const secs = raw.includes(":")
      ? raw.split(":").reduce((total, part) => total * 60 + parseInt(part, 10), 0)
      : parseInt(raw, 10);
    if (isNaN(secs)) return "";
    const minutes = Math.floor(secs / 60);
    const seconds = secs % 60;
    return minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
  }

  private getAtomEntryUrl(entry: Element): string {
    let fallbackHref = "";
    for (const link of this.getFeedElements(entry, ["link"])) {
      const href = link.getAttribute("href")?.trim();
      if (!href) continue;
      const rel = (link.getAttribute("rel") || "alternate").toLowerCase();
      if (rel === "alternate") return href;
      if (!fallbackHref) fallbackHref = href;
    }
    if (fallbackHref) return fallbackHref;

    const videoId = this.getFeedElementText(entry, ["yt:videoId", "videoId"]);
    return videoId ? `https://www.youtube.com/watch?v=${videoId}` : "";
  }

  private parseFeedWithDom(text: string): { feedTitle: string; episodes: PodcastEpisode[] } | null {
    if (typeof DOMParser === "undefined") return null;
    const document = new DOMParser().parseFromString(text, "text/xml");
    if (document.getElementsByTagName("parsererror").length) return null;

    const feedTitle =
      this.getFeedElementText(document.documentElement, ["title"]) || "Podcast";
    const episodes: PodcastEpisode[] = [];

    this.getFeedElements(document, ["item"]).forEach((item) => {
      const url =
        this.getFeedElementAttribute(item, ["enclosure"], "url") ||
        this.getFeedElementAttribute(item, ["media:content", "content"], "url");
      if (!url) return;
      episodes.push({
        title: this.getFeedElementText(item, ["title"]) || "Untitled",
        url,
        date: this.getFeedElementText(item, ["pubDate", "published", "updated"]),
        duration: this.formatFeedDuration(
          this.getFeedElementText(item, ["itunes:duration", "duration"]) ||
            this.getFeedElementAttribute(item, ["media:content", "content"], "duration"),
        ),
        description: this.getFeedElementText(item, [
          "description",
          "media:description",
          "summary",
        ]).slice(0, 160),
      });
    });

    this.getFeedElements(document, ["entry"]).forEach((entry) => {
      const url = this.getAtomEntryUrl(entry);
      if (!url) return;
      episodes.push({
        title: this.getFeedElementText(entry, ["media:title", "title"]) || "Untitled",
        url,
        date: this.getFeedElementText(entry, ["published", "updated"]),
        duration: this.formatFeedDuration(
          this.getFeedElementAttribute(entry, ["media:content", "content"], "duration"),
        ),
        description: this.getFeedElementText(entry, [
          "media:description",
          "summary",
          "description",
        ]).slice(0, 160),
      });
    });

    return { feedTitle, episodes };
  }

  private parseFeedWithRegex(text: string): { feedTitle: string; episodes: PodcastEpisode[] } {
    const feedTitleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const feedTitle = feedTitleMatch
      ? this.cleanFeedText(feedTitleMatch[1])
      : "Podcast";
    const episodes: PodcastEpisode[] = [];
    let idx = 0;

    while (idx < text.length) {
      const itemStart = text.indexOf("<item", idx);
      if (itemStart === -1) break;
      const itemEnd = text.indexOf("</item>", itemStart);
      if (itemEnd === -1) break;
      const itemText = text.slice(itemStart, itemEnd + 7);
      const titleMatch = itemText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const encMatch =
        itemText.match(/<enclosure[^>]*url="([^"]+)"/i) ||
        itemText.match(/<media:content[^>]*url="([^"]+)"/i);
      const dateMatch = itemText.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);
      const durMatch =
        itemText.match(/<itunes:duration[^>]*>([^<]+)<\/itunes:duration>/i) ||
        itemText.match(/<duration[^>]*>([^<]+)<\/duration>/i) ||
        itemText.match(/<media:content[^>]*duration="([^"]+)"/i);
      const descMatch =
        itemText.match(/<description[^>]*>([\s\S]*?)<\/description>/i) ||
        itemText.match(/<media:description[^>]*>([\s\S]*?)<\/media:description>/i);
      if (encMatch) {
        episodes.push({
          title: titleMatch ? this.cleanFeedText(titleMatch[1]) : "Untitled",
          url: encMatch[1],
          date: dateMatch ? this.cleanFeedText(dateMatch[1]) : "",
          duration: this.formatFeedDuration(durMatch?.[1]),
          description: descMatch ? this.cleanFeedText(descMatch[1]).slice(0, 160) : "",
        });
      }
      idx = itemEnd + 7;
    }

    idx = 0;
    while (idx < text.length) {
      const entryStart = text.indexOf("<entry", idx);
      if (entryStart === -1) break;
      const entryEnd = text.indexOf("</entry>", entryStart);
      if (entryEnd === -1) break;
      const entryText = text.slice(entryStart, entryEnd + 8);
      const videoIdMatch = entryText.match(/<yt:videoId[^>]*>([\s\S]*?)<\/yt:videoId>/i);
      const linkTagMatch =
        entryText.match(/<link\b[^>]*rel="alternate"[^>]*>/i) ||
        entryText.match(/<link\b[^>]*>/i);
      const hrefMatch = linkTagMatch?.[0].match(/\bhref="([^"]+)"/i);
      const titleMatch =
        entryText.match(/<media:title[^>]*>([\s\S]*?)<\/media:title>/i) ||
        entryText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const dateMatch =
        entryText.match(/<published[^>]*>([\s\S]*?)<\/published>/i) ||
        entryText.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i);
      const descMatch =
        entryText.match(/<media:description[^>]*>([\s\S]*?)<\/media:description>/i) ||
        entryText.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i);
      const durMatch = entryText.match(/<media:content[^>]*duration="([^"]+)"/i);
      const url = hrefMatch?.[1] ||
        (videoIdMatch ? `https://www.youtube.com/watch?v=${this.cleanFeedText(videoIdMatch[1])}` : "");
      if (url) {
        episodes.push({
          title: titleMatch ? this.cleanFeedText(titleMatch[1]) : "Untitled",
          url,
          date: dateMatch ? this.cleanFeedText(dateMatch[1]) : "",
          duration: this.formatFeedDuration(durMatch?.[1]),
          description: descMatch ? this.cleanFeedText(descMatch[1]).slice(0, 160) : "",
        });
      }
      idx = entryEnd + 8;
    }

    return { feedTitle, episodes };
  }

  async fetchPodcastEpisodes(
    feedUrl: string,
  ): Promise<{ feedTitle: string; episodes: PodcastEpisode[]; error: string | null }> {
    try {
      const response = await requestUrl(feedUrl);
      const text = response.text;
      const parsed = this.parseFeedWithDom(text) || this.parseFeedWithRegex(text);
      const { feedTitle, episodes } = parsed;
      if (!episodes.length) {
        return {
          feedTitle,
          episodes: [],
          error: "No playable videos or episodes found in this feed.",
        };
      }
      return { feedTitle, episodes, error: null };
    } catch (e) {
      return {
        feedTitle: "Podcast",
        episodes: [],
        error:
          "Failed to load podcast feed. The server may block cross-origin requests.",
      };
    }
  }

  // ---- File/folder helpers ----
  async ensureFolder(folderPath: string): Promise<string> {
    const normalized = normalizePath(folderPath);
    if (await this.app.vault.adapter.exists(normalized)) return normalized;
    const parts = normalized.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? current + "/" + part : part;
      if (!(await this.app.vault.adapter.exists(current))) {
        await this.app.vault.createFolder(current);
      }
    }
    return normalized;
  }

  getMediaFilesInFolder(folderPath: string): MediaFileEntry[] {
    if (this.isSystemFolderPath(folderPath)) {
      try {
        const fs = this.getNodeFs();
        const path = this.getNodePath();
        if (!fs || !path) return [];
        const found: MediaFileEntry[] = [];
        const walk = (dir: string) => {
          let entries: Array<{ name: string; isDirectory(): boolean }>;
          try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
          } catch {
            entries = [];
          }
          for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              walk(fullPath);
              continue;
            }
            const ext = path
              .extname(entry.name)
              .replace(".", "")
              .toLowerCase();
            if (!MEDIA_EXTENSIONS.includes(ext)) continue;
            found.push({
              basename: path.basename(entry.name, path.extname(entry.name)),
              path: fullPath,
              playableUrl: "__system__:" + fullPath,
              vaultFile: null,
            });
          }
        };
        walk(folderPath);
        return found.sort((a, b) =>
          a.path.localeCompare(b.path, undefined, { numeric: true }),
        );
      } catch {
        return [];
      }
    }
    const normalized = normalizePath(folderPath);
    return this.app.vault
      .getFiles()
      .filter((file) => {
        const ext = file.extension.toLowerCase();
        return (
          MEDIA_EXTENSIONS.includes(ext) &&
          (file.path === normalized ||
            file.path.startsWith(normalized + "/"))
        );
      })
      .map((file) => ({
        basename: file.basename,
        path: file.path,
        playableUrl: this.app.vault.getResourcePath(file),
        vaultFile: file,
      }))
      .sort((a, b) =>
        a.path.localeCompare(b.path, undefined, { numeric: true }),
      );
  }

  isSystemFolderPath(folderPath: string): boolean {
    return /^([a-zA-Z]:\\|\\\\|\/)/.test(folderPath);
  }

  // ---- Editor helpers ----
  getActiveEditor(): Editor | null {
    const markdownView =
      this.app.workspace.getActiveViewOfType(MarkdownView);
    if (markdownView?.editor) return markdownView.editor;
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      if (leaf.view instanceof MarkdownView) return leaf.view.editor;
    }
    return this.editor;
  }

  getMarkdownViewForEditor(editor: Editor | null): MarkdownView | null {
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      if (leaf.view instanceof MarkdownView && (!editor || leaf.view.editor === editor)) {
        return leaf.view;
      }
    }
    return this.app.workspace.getActiveViewOfType(MarkdownView);
  }

  seekToTimestamp(seconds: number): void {
    const fallbackUrl = toExternalTimestampUrl(
      this.currentUrlKey || this.currentUrl || "",
      seconds,
    );
    if (fallbackUrl && Platform.isMobileApp) {
      if (this.currentUrlCanSeek && this.player) {
        this.player.seekTo(seconds);
      } else {
        window.open(fallbackUrl, "_blank", "noopener,noreferrer");
      }
      return;
    }
    if (this.player) this.player.seekTo(seconds);
    else if (fallbackUrl) window.open(fallbackUrl, "_blank", "noopener,noreferrer");
  }

  getTimestampLabel(entry: { time: string; subhead?: string }): string {
    const mode = this.settings.timestampDisplayMode || "time-subhead";
    const subhead = entry.subhead?.trim() || "";
    if (mode === "subhead" && subhead) return subhead;
    if (mode === "time") return entry.time;
    return subhead ? `${entry.time} ${subhead}` : entry.time;
  }

  renderTimestampButtonLabel(button: HTMLElement, entry: TimestampNode): void {
    button.empty();
    const mode = this.settings.timestampDisplayMode || "time-subhead";
    const hasSubhead = Boolean(entry.subhead);
    if (mode === "subhead" && hasSubhead) {
      button.createSpan({ cls: "smn-timestamp-subhead", text: entry.subhead });
      return;
    }
    button.createSpan({ cls: "smn-timestamp-time", text: entry.time });
    if (mode !== "time" && hasSubhead) {
      button.createSpan({ cls: "smn-timestamp-subhead", text: entry.subhead });
    }
  }

  extractTimestampEntriesFromSource(source: string): TimestampNode[] {
    const entries: TimestampNode[] = [];
    let currentSubhead = "";
    const lines = source.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      const subhead = noteSubhead(trimmed);
      if (subhead !== undefined) {
        currentSubhead = subhead;
        continue;
      }
      const timeRegex = /\b\d{1,2}:\d{1,2}(?::\d{1,2})?\b/g;
      let timeMatch: RegExpExecArray | null;
      while ((timeMatch = timeRegex.exec(line)) !== null) {
        const seconds = parseTimestampToSeconds(timeMatch[0]);
        if (seconds == null) continue;
        const time = formatSecondsAsTimestamp(seconds);
        const node: TimestampNode = {
          time,
          subhead: currentSubhead,
          label: "",
          seconds,
        };
        node.label = this.getTimestampLabel(node);
        entries.push(node);
      }
    }
    return entries;
  }

  getTimestampPreviewRange(content: string, seconds: number): {
    text: string;
    startLine: number;
    endLine: number;
  } | null {
    const lines = content.split("\n");
    const time = formatSecondsAsTimestamp(seconds);
    const compactTime = time.replace(/^00:/, "");
    const index = lines.findIndex((line) =>
      line.includes(time) || line.includes(compactTime),
    );
    if (index < 0) return null;
    const start = Math.max(0, index - 2);
    const end = Math.min(lines.length, index + 5);
    const text = lines
      .slice(start, end)
      .join("\n")
      .slice(0, 700);
    return { text, startLine: start, endLine: end };
  }

  extractTimestampEntries(content: string): TimestampNode[] {
    const entries: TimestampNode[] = [];
    const blockRegex = /```timestamp\s*\n([\s\S]*?)```/g;
    let blockMatch: RegExpExecArray | null;
    while ((blockMatch = blockRegex.exec(content)) !== null) {
      const nodes = this.extractTimestampEntriesFromSource(blockMatch[1]);
      nodes.forEach((node) => {
        const preview = this.getTimestampPreviewRange(content, node.seconds);
        if (preview) {
          node.preview = preview.text;
          node.previewStartLine = preview.startLine;
          node.previewEndLine = preview.endLine;
        }
      });
      entries.push(...nodes);
    }
    return entries;
  }

  extractTimestampEntriesByMedia(content: string): TimestampNode[] {
    const entries: TimestampNode[] = [];
    const blockRegex = /```(timestamp-url|timestamp)\s*\n([\s\S]*?)```/g;
    let currentMediaUrl = "";
    let blockMatch: RegExpExecArray | null;
    while ((blockMatch = blockRegex.exec(content)) !== null) {
      if (blockMatch[1] === "timestamp-url") {
        currentMediaUrl = parseTimestampUrlBlock(blockMatch[2].trim()).url;
        continue;
      }
      const nodes = this.extractTimestampEntriesFromSource(blockMatch[2]);
      nodes.forEach((node) => {
        node.mediaUrl = currentMediaUrl;
        const preview = this.getTimestampPreviewRange(content, node.seconds);
        if (preview) {
          node.preview = preview.text;
          node.previewStartLine = preview.startLine;
          node.previewEndLine = preview.endLine;
        }
        entries.push(node);
      });
    }
    return entries;
  }

  getTimestampMediaMatchKeys(rawUrl?: string | null): string[] {
    const keys = new Set<string>();
    const add = (value?: string | null) => {
      const normalized = normalizeMediaCandidate(value || "");
      if (!normalized) return;
      keys.add(normalized);
      keys.add(this.getStableSubtitleKey(normalized));
      keys.add(this.getDirectUrlKey(normalized));
      if (isYouTubeUrl(normalized)) keys.add(toYouTubeWatchUrl(normalized));
    };
    add(rawUrl);
    const resolved = rawUrl ? this.resolveMediaUrl(rawUrl) : null;
    if (resolved) {
      add(resolved.displayPath);
      add(resolved.playableUrl);
      add(this.getStableSubtitleKey(resolved.playableUrl, resolved.vaultFile || null));
      add(this.getStableSubtitleKey(resolved.displayPath, resolved.vaultFile || null));
    }
    for (const [key, entry] of Object.entries(this.directUrlMap || {})) {
      if (!entry?.directUrl) continue;
      if (keys.has(key) || keys.has(entry.originalUrl) || keys.has(entry.directUrl)) {
        add(key);
        add(entry.originalUrl);
        add(entry.directUrl);
      }
    }
    return [...keys];
  }

  timestampNodeMatchesMedia(node: TimestampNode, mediaUrl: string, displayPath?: string): boolean {
    if (!node.mediaUrl) return false;
    const candidates = new Set<string>([
      ...this.getTimestampMediaMatchKeys(mediaUrl),
      ...this.getTimestampMediaMatchKeys(displayPath),
    ]);
    return this.getTimestampMediaMatchKeys(node.mediaUrl).some((key) => candidates.has(key));
  }

  async getTimestampEntriesForNote(
    notePath: string,
    mediaUrl?: string,
    displayPath?: string,
  ): Promise<TimestampNode[]> {
    if (!notePath) return [];
    const file = this.app.vault.getAbstractFileByPath(notePath);
    if (!(file instanceof TFile)) return [];
    try {
      const content = await this.app.vault.read(file);
      if (!mediaUrl) return this.extractTimestampEntries(content);
      return this.extractTimestampEntriesByMedia(content)
        .filter((node) => this.timestampNodeMatchesMedia(node, mediaUrl, displayPath));
    } catch {
      return [];
    }
  }

  clearMobileTimestampRail(): void {
    this.mobileTimestampRailEl?.remove();
    this.mobileTimestampRailEl = null;
    this.mobileTimestampRailView?.containerEl.removeClass("smn-mobile-timestamp-mode");
    this.mobileTimestampRailView = null;
    this.mobileTimestampRailEditMode = false;
  }

  async toggleMobileTimestampRail(): Promise<void> {
    this.settings.showMobileTimestampRail = this.settings.showMobileTimestampRail === false;
    await this.saveSettings();

    if (!Platform.isMobileApp) {
      new Notice(
        `Mobile timestamp rail ${this.settings.showMobileTimestampRail ? "enabled" : "disabled"}.`,
      );
      return;
    }

    if (this.settings.showMobileTimestampRail === false) {
      this.clearMobileTimestampRail();
      new Notice("Mobile timestamp rail disabled.");
      return;
    }

    const editor = this.getActiveEditor();
    await this.showMobileTimestampRail(editor);
    new Notice("Mobile timestamp rail enabled.");
  }

  async toggleMobileTimestampRailEditMode(): Promise<void> {
    this.mobileTimestampRailEditMode = !this.mobileTimestampRailEditMode;

    if (!Platform.isMobileApp) {
      new Notice(
        `Mobile timestamp rail edit mode ${this.mobileTimestampRailEditMode ? "enabled" : "disabled"}.`,
      );
      return;
    }

    const editor = this.getActiveEditor();
    if (this.mobileTimestampRailEl) {
      await this.showMobileTimestampRail(editor);
    }
    new Notice(
      this.mobileTimestampRailEditMode
        ? "Mobile timestamp rail edit mode enabled."
        : "Mobile timestamp rail preview mode restored.",
    );
  }

  async saveMobileTimestampPreview(
    view: MarkdownView,
    startLine: number,
    endLine: number,
    nextText: string,
  ): Promise<void> {
    const normalizedText = nextText.replace(/\r/g, "");
    const editor = view.editor;
    if (editor) {
      editor.replaceRange(
        normalizedText,
        { line: startLine, ch: 0 },
        {
          line: endLine,
          ch: 0,
        },
      );
      new Notice("Note snippet updated.");
      return;
    }
    if (!view.file) return;
    const content = await this.app.vault.read(view.file);
    const lines = content.split("\n");
    lines.splice(startLine, endLine - startLine, ...normalizedText.split("\n"));
    await this.app.vault.modify(view.file, lines.join("\n"));
    new Notice("Note snippet updated.");
  }

  async showMobileTimestampRail(editor: Editor | null): Promise<void> {
    if (!Platform.isMobileApp) return;
    if (this.settings.showMobileTimestampRail === false) {
      this.clearMobileTimestampRail();
      return;
    }
    const view = this.getMarkdownViewForEditor(editor);
    if (!view) return;
    const content = editor
      ? editor.getValue()
      : view.file
        ? await this.app.vault.read(view.file)
        : "";
    const currentMediaUrl = this.currentMediaSourceUrl || this.currentUrlKey || this.currentUrl || "";
    const currentDisplayPath = this.currentMediaDisplayPath || this.currentMediaSourceUrl || "";
    const timestamps = currentMediaUrl
      ? this.extractTimestampEntriesByMedia(content)
        .filter((node) => this.timestampNodeMatchesMedia(node, currentMediaUrl, currentDisplayPath))
      : this.extractTimestampEntries(content);
    this.clearMobileTimestampRail();

    view.containerEl.addClass("smn-mobile-timestamp-mode");
    this.mobileTimestampRailView = view;
    const rail = view.containerEl.createDiv({ cls: "smn-mobile-timestamp-rail" });
    this.mobileTimestampRailEl = rail;

    const header = rail.createDiv({ cls: "smn-mobile-timestamp-rail-header" });
    const headerText = header.createDiv({ cls: "smn-mobile-timestamp-rail-title" });
    headerText.createSpan({ text: "Timestamps" });
    headerText.createEl("small", {
      text: view.file?.basename || "Current note",
    });
    const closeBtn = header.createEl("button", {
      cls: "smn-mobile-timestamp-rail-close",
      text: "Exit",
      title: "Show the full note again",
    });
    closeBtn.addEventListener("click", () => this.clearMobileTimestampRail());

    const list = rail.createDiv({ cls: "smn-mobile-timestamp-rail-list" });
    if (!timestamps.length) {
      list.createDiv({
        cls: "smn-mobile-timestamp-rail-empty",
        text: "No timestamp blocks found in this note.",
      });
      const exitBtn = rail.createEl("button", {
        cls: "smn-mobile-timestamp-rail-exit",
        text: "Exit timestamp rail",
      });
      exitBtn.addEventListener("click", () => this.clearMobileTimestampRail());
      return;
    }
    timestamps.forEach((entry) => {
      const item = list.createDiv({ cls: "smn-mobile-timestamp-rail-row" });
      const button = item.createEl("button", {
        cls: "smn-mobile-timestamp-rail-item",
        text: entry.label,
      });
      button.addEventListener("click", () => this.seekToTimestamp(entry.seconds));
      if (
        this.settings.showMobileTimestampRailPreview === true &&
        entry.preview &&
        entry.previewStartLine != null &&
        entry.previewEndLine != null
      ) {
        const expandBtn = item.createEl("button", {
          cls: "smn-mobile-timestamp-rail-expand",
          text: "+",
          title: this.mobileTimestampRailEditMode
            ? "Edit nearby note content"
            : "Preview nearby note content",
        });
        const preview = item.createDiv({ cls: "smn-mobile-timestamp-rail-preview" });
        if (this.mobileTimestampRailEditMode) {
          const textarea = preview.createEl("textarea", {
            cls: "smn-mobile-timestamp-rail-editor",
            text: entry.preview,
          });
          const actions = preview.createDiv({ cls: "smn-mobile-timestamp-rail-actions" });
          const saveBtn = actions.createEl("button", {
            cls: "smn-mobile-timestamp-rail-save",
            text: "Save",
          });
          saveBtn.addEventListener("click", async (event) => {
            event.stopPropagation();
            saveBtn.disabled = true;
            await this.saveMobileTimestampPreview(
              view,
              entry.previewStartLine!,
              entry.previewEndLine!,
              textarea.value,
            );
            saveBtn.disabled = false;
          });
        } else {
          preview.createDiv({
            cls: "smn-mobile-timestamp-rail-preview-text",
            text: entry.preview,
          });
        }
        preview.hidden = true;
        expandBtn.setAttribute("aria-expanded", "false");
        expandBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          preview.hidden = !preview.hidden;
          expandBtn.setAttribute("aria-expanded", String(!preview.hidden));
          expandBtn.setText(preview.hidden ? "+" : "−");
        });
      }
    });
    const exitBtn = rail.createEl("button", {
      cls: "smn-mobile-timestamp-rail-exit",
      text: "Exit timestamp rail",
    });
    exitBtn.addEventListener("click", () => this.clearMobileTimestampRail());
  }

  buildLibraryNote(
    url: string,
    meta: {
      displayPath?: string;
      sourceLabel?: string;
      title?: string;
      description?: string;
    },
  ): string {
    const lines: string[] = [];
    if (this.settings.noteTitle) lines.push("", this.settings.noteTitle);
    const alias = meta.title || meta.displayPath?.split("/").pop()?.replace(/\.[^.]+$/, "") || "";
    const link = meta.displayPath || url;
    lines.push("```timestamp-url");
    lines.push(alias ? alias + " | " + link : link);
    lines.push("```");
    if (meta.sourceLabel || meta.title) {
      const label = [meta.sourceLabel, meta.title]
        .filter(Boolean)
        .join(": ");
      lines.push("> 🎙 " + label);
    }
    if (meta.description) lines.push("> " + meta.description);
    return lines.join("\n") + "\n";
  }

  async openLibraryMedia(
    url: string,
    vaultFile: TFile | null,
    meta: {
      title?: string;
      description?: string;
      sourceLabel?: string;
      displayPath?: string;
    },
    options?: { skipInsert?: boolean; directPlaybackOverride?: PlaybackOverride },
  ): Promise<void> {
    const path = vaultMediaPath(url) ?? (/^https?:/i.test(url) ? null : vaultMediaPath(meta.displayPath || ""));
    let playbackUrl = url;
    if (vaultFile) {
      playbackUrl = this.app.vault.getResourcePath(vaultFile);
    } else if (path) {
      const resolved = this.resolveMediaUrl(path);
      if (!resolved?.vaultFile) {
        new Notice(`Cannot open vault media: ${path}`);
        return;
      }
      vaultFile = resolved.vaultFile;
      playbackUrl = resolved.playableUrl;
    }
    const source = vaultFile?.path ?? url;
    const editor = this.getActiveEditor();
    const sourceNote = this.app.workspace.getActiveFile();
    if (editor && this.settings.autoInsertLibraryNote && !options?.skipInsert) {
      this.editor = editor;
      editor.replaceSelection(this.buildLibraryNote(source, meta));
    }
    await this.activateView(
      playbackUrl,
      editor,
      vaultFile || null,
      {
        alias: meta.title,
        sourceUrl: meta.displayPath || source,
        displayPath: meta.displayPath || source,
        directPlaybackOverride: options?.directPlaybackOverride,
      },
    );
    // Track this media in the saved media collection
    await this.trackTimestamp(source, {
      displayPath: meta.displayPath || source,
      sourceLabel: vaultFile && (!meta.sourceLabel || meta.sourceLabel === "URL") ? "Vault" : meta.sourceLabel,
      title: meta.title || meta.displayPath || source,
    }, sourceNote);
    await this.refreshLibraryView();
  }

  // ---- Timestamp collection ----
  async trackTimestamp(
    url: string,
    _meta: { displayPath?: string; sourceLabel?: string; title?: string; },
    activeFile = this.app.workspace.getActiveFile(),
  ): Promise<void> {
    const notePath = activeFile?.path || "";
    const entry: TimestampEntry = {
      url: url,
      displayPath: _meta.displayPath || url,
      notePath: notePath,
      title: _meta.title || _meta.displayPath || urlToSafeName(url),
      sourceLabel: _meta.sourceLabel || "",
      tags: [],
      lastOpened: Date.now(),
    };
    const collection = this.settings.timestampCollection || [];

    // Auto-sync frontmatter tags from the note file
    if (activeFile) {
      try {
        const cache = this.app.metadataCache.getFileCache(activeFile);
        if (cache?.frontmatter?.tags && Array.isArray(cache.frontmatter.tags)) {
          entry.tags = [...cache.frontmatter.tags];
        }
      } catch {
        // ignore frontmatter parse errors
      }
    }

    // Deduplicate by url+notePath
    const existing = collection.findIndex(
      (e) => matchesSavedMedia(e, entry.url, entry.notePath)
    );
    if (existing >= 0) {
      // Merge frontmatter tags with existing manual tags
      const merged = new Set([...entry.tags, ...collection[existing].tags]);
      entry.tags = [...merged];
      collection[existing] = entry;
    } else {
      collection.unshift(entry);
    }
    // Keep max 100 entries
    if (collection.length > 100) collection.length = 100;
    this.settings.timestampCollection = collection;
    await this.saveSettings();
  }

  // ---- Reconcile saved media from vault notes ----
  async reconcileTimestampCollection(): Promise<void> {
    const allFiles = this.app.vault.getMarkdownFiles();
    const collection = (this.settings.timestampCollection || []) as TimestampEntry[];
    const newCollection: TimestampEntry[] = [];
    const seen = new Set<string>();

    for (const file of allFiles) {
      try {
        const content = await this.app.vault.read(file);
        // Find all ```timestamp-url blocks
        const regex = /```timestamp-url\n([\s\S]*?)\n```/g;
        let match;
        while ((match = regex.exec(content)) !== null) {
          const raw = match[1].trim();
          if (!raw) continue;
          const parsedBlock = parseTimestampUrlBlock(raw);
          const blockUrl = parsedBlock.url;
          const blockAlias = parsedBlock.alias;
          const resolved = this.resolveMediaUrl(blockUrl);
          const url = resolved?.vaultFile?.path ?? resolved?.playableUrl ?? (/^https?:\/\//i.test(blockUrl) ? blockUrl : "");
          if (!url) continue;

          const key = url + "|" + file.path;
          if (seen.has(key)) continue;
          seen.add(key);

          // Find existing entry to preserve manual tags
          const existing = collection.find(
            (e) => matchesSavedMedia(e, url, file.path)
          );

          // Get frontmatter tags
          let fmTags: string[] = [];
          try {
            const cache = this.app.metadataCache.getFileCache(file);
            if (cache?.frontmatter?.tags && Array.isArray(cache.frontmatter.tags)) {
              fmTags = [...cache.frontmatter.tags];
            }
          } catch {
            // ignore
          }

          const entry: TimestampEntry = {
            url,
            displayPath: resolved?.displayPath || blockUrl,
            notePath: file.path,
            title: blockAlias || resolved?.displayPath?.split("/").pop()?.replace(/\.[^.]+$/, "") || file.basename,
            sourceLabel: resolved?.isVaultFile ? "Vault" : "URL",
            tags: existing
              ? [...new Set([...fmTags, ...existing.tags])]
              : fmTags,
            lastOpened: existing?.lastOpened || Date.now(),
          };
          newCollection.push(entry);
        }
      } catch {
        // skip unreadable files
      }
    }

    // Cap at 100
    if (newCollection.length > 100) newCollection.length = 100;
    this.settings.timestampCollection = newCollection;
    await this.saveSettings();
    new Notice(`Saved Media reconciled: ${newCollection.length} entries from ${allFiles.length} notes.`);
  }
  // ---- View management ----
  async activateLibraryView(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(LIBRARY_VIEW)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false)!;
      await leaf.setViewState({ type: LIBRARY_VIEW, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.view instanceof MediaLibraryView) {
      await leaf.view.render();
    }
  }

  async refreshLibraryView(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(LIBRARY_VIEW);
    for (const leaf of leaves) {
      if (leaf.view instanceof MediaLibraryView) {
        await leaf.view.render();
      }
    }
  }

  async getOrCreateVideoLeaf(): Promise<WorkspaceLeaf | null> {
    const workspace = this.app.workspace;
    const players = workspace.getLeavesOfType(VIDEO_VIEW);
    const existing = players.find(leaf => leaf.view instanceof VideoView) ?? players[0];
    const library = workspace.getLeavesOfType(LIBRARY_VIEW)[0];
    const splitLibrary = library && !(Platform.isIosApp && Platform.isTablet);

    const open = async (useTab: boolean): Promise<WorkspaceLeaf | null> => {
      let leaf = useTab ? null : existing;
      try {
        if (!leaf) {
          if (useTab) leaf = workspace.getLeaf("tab");
          else if (splitLibrary) leaf = workspace.createLeafBySplit(library, "vertical");
          else leaf = workspace.getRightLeaf(false);
          if (!leaf) return null;
          await leaf.setViewState({ type: VIDEO_VIEW, active: true });
        }
        // Restored tabs may still contain a DeferredView until revealLeaf resolves.
        await workspace.revealLeaf(leaf);
        if (leaf.view instanceof VideoView) return leaf;
      } catch {
        // A mobile drawer may reject a split or fail to reveal the player.
      }
      if (leaf && leaf !== existing && [VIDEO_VIEW, "empty"].includes(leaf.getViewState().type)) {
        leaf.detach();
      }
      return null;
    };

    let player = await open(false);
    if (!player && Platform.isMobileApp) player = await open(true);
    if (!player) new Notice("Could not open the Smart Media Notes player. Reopen the media library and try again.");
    return player;
  }

  async startVoiceRecording(): Promise<void> {
    await this.voiceLibrary.start(this.editor);
  }

  async stopVoiceRecording(editor: Editor): Promise<void> {
    await this.voiceLibrary.stop(editor);
  }

  // ---- Main activate view ----
  async activateView(
    url: string,
    editor: Editor | null,
    vaultFile: TFile | null = null,
    mediaContext?: {
      alias?: string;
      sourceUrl?: string;
      displayPath?: string;
      directPlaybackOverride?: PlaybackOverride;
      startTime?: number;
    },
  ): Promise<void> {
    let resolvedUrl = url;
    if (!vaultFile && vaultMediaPath(url)) {
      const resolved = this.resolveMediaUrl(url);
      if (!resolved?.vaultFile) {
        new Notice(`Cannot open vault media: ${url}`);
        return;
      }
      vaultFile = resolved.vaultFile;
      resolvedUrl = resolved.playableUrl;
    }
    let systemPath: string | null = null;
    if (url.startsWith("__system__:")) {
      systemPath = url.slice(11);
      resolvedUrl = (await this.resolveSystemFilePath(systemPath))!;
      if (!resolvedUrl) {
        new Notice(
          "Cannot access system file. It may be outside the vault or inaccessible.",
        );
        return;
      }
    }
    let usedDirectUrl = false;
    let directEntry: DirectUrlEntry | undefined;
    const override = mediaContext?.directPlaybackOverride;
    const bili = isBilibiliUrl(url) ? bilibiliMode(this.settings.bilibiliPlayback, override) : undefined;
    const shouldUseDirectPlayback = bili ? bili === 'ytdlp' :
      override ?? (Platform.isMobileApp && isYouTubeUrl(url) ? true : this.settings.directPlayback);
    if (
      !systemPath &&
      shouldUseDirectPlayback &&
      /^https?:\/\//i.test(url)
    ) {
      await this.loadDirectUrlMapFromVault();
      const directUrl = this.getValidDirectUrl(
        url,
        mediaContext?.sourceUrl,
        mediaContext?.displayPath,
      );
      if (directUrl) {
        resolvedUrl = directUrl;
        usedDirectUrl = true;
        directEntry = this.getDirectUrlEntry(url, mediaContext?.sourceUrl, mediaContext?.displayPath) ?? undefined;
      }
    }
    if (!usedDirectUrl && !systemPath && Platform.isMobileApp && isYouTubeUrl(url)) {
      this.clearMobileTimestampRail();
      window.open(mediaContext?.startTime != null
        ? toExternalTimestampUrl(url, mediaContext.startTime) || toYouTubeWatchUrl(url)
        : toYouTubeWatchUrl(url), "_blank", "noopener,noreferrer");
      new Notice("Opening YouTube externally on mobile.");
      return;
    }
    if (bili === 'ytdlp' && !usedDirectUrl) new Notice('No valid yt-dlp link. Opening the original Bilibili page.');
    let isBilibiliDirectAttempt = false;
    if (!systemPath && bili && !usedDirectUrl && (bili === 'cookie' || new URL(normalizeMediaCandidate(url)).hostname === 'b23.tv')) {
      const source = await resolveBilibiliSource(url, {
        preferDirect: bili === 'cookie',
        cookie: bili === 'cookie' ? this.settings.bilibiliCookie : undefined,
      });
      resolvedUrl = source.url;
      if (source.type === "direct") {
        isBilibiliDirectAttempt = true;
        new Notice("Bilibili built-in playback enabled.");
      } else if (bili === 'cookie') {
        new Notice("Bilibili Cookie playback unavailable. Opening the original page.");
      }
    }
    const leaf = await this.getOrCreateVideoLeaf();
    if (!leaf || !(leaf.view instanceof VideoView)) return;
    const playerView = leaf.view;
    if (playerView.currentEphemeralState?.url !== resolvedUrl) {
      this.player = null;
      this.setPlaying = null;
    }
    this.currentUrl = resolvedUrl;
    this.currentUrlKey = vaultFile?.path ?? (systemPath || isBilibiliUrl(url) || usedDirectUrl ? url : resolvedUrl);
    this.currentUrlCanSeek = usedDirectUrl || isBilibiliDirectAttempt || (!isYouTubeUrl(url) && !bili);
    this.currentMediaAlias = mediaContext?.alias || "";
    this.currentMediaSourceUrl = mediaContext?.sourceUrl || url;
    this.currentMediaDisplayPath = mediaContext?.displayPath || mediaContext?.sourceUrl || url;
    this.currentMediaVaultFile = vaultFile;
    const resumeKey = vaultFile?.path ?? url;
    const start = mediaContext?.startTime ?? this.settings.urlStartTimeMap.get(resumeKey)
      ?? this.settings.urlStartTimeMap.get(url) ?? 0;
    const playbackSession = this.transcriptPlayback.begin(this.getSubtitleAliasKeys(url, vaultFile), start);
    this.editor = editor;
    try {
      await this.showMobileTimestampRail(editor);
    } catch {
      this.clearMobileTimestampRail();
      new Notice("The timestamp rail could not load. Opening the player without it.");
    }

    const subs = await this.getSubtitlesForUrl(url, vaultFile);
    if (leaf.view !== playerView || this.currentUrl !== resolvedUrl) return;
    const audio = (directEntry && playbackTracks(directEntry).audioOnly) || isAudioFile(url) ||
      (systemPath ? isAudioFile(systemPath) : false) ||
      (vaultFile?.extension
        ? !getVideoFormats().includes(vaultFile.extension.toLowerCase())
        : false);
    const isCurrentPlayer = () => this.currentUrl === resolvedUrl && leaf.view instanceof VideoView &&
      leaf.view.currentEphemeralState?.setupError === state.setupError;
    const state: VideoEphemeralState = {
      url: resolvedUrl,
      setupPlayer: (player, setPlaying) => {
        this.player = player;
        this.setPlaying = setPlaying;
      },
      setupError: (err: string) => {
        if (!isCurrentPlayer()) return;
        if (isBilibiliDirectAttempt) {
          new Notice("Bilibili direct playback failed. Falling back to embedded player.");
          void this.activateView(url, editor, vaultFile, { ...mediaContext, directPlaybackOverride: false });
          return;
        }
        if (usedDirectUrl) {
          new Notice(`${err} Switching to Original playback.`, 12000);
          void this.invalidateDirectUrl(
            url,
            [mediaContext?.sourceUrl, mediaContext?.displayPath],
            err,
            directEntry,
          ).finally(() => {
            if (!isCurrentPlayer()) return;
            void this.activateView(url, editor, vaultFile, {
              ...mediaContext,
              directPlaybackOverride: false,
            });
          });
          return;
        }
        if (vaultFile || state.isHls || isHlsUrl(resolvedUrl)) {
          new Notice(err, 12000);
          return;
        }
        if (editor) {
          editor.replaceSelection(
            editor.getSelection() +
              `\n> [!error] Streaming Error \n> ${err}\n`,
          );
        }
      },
      saveTimeOnUnload: async () => {
        this.transcriptPlayback.stop(playbackSession);
        if (this.player) {
          this.settings.urlStartTimeMap.set(
            resumeKey,
            Number(this.player.getCurrentTime().toFixed(0)),
          );
        }
        this.clearMobileTimestampRail();
        await this.saveSettings();
      },
      start,
      subtitles: subs,
      onSubtitleChange: this.setCurrentSubtitle.bind(this),
      onPlaybackTimeChange: (seconds) => this.transcriptPlayback.update(playbackSession, seconds),
      showSubtitleOverlay:
        this.settings.showSubtitleOverlay !== false,
      showSubtitleBrowser:
        this.settings.showSubtitleBrowser !== false,
      subtitleOverlayFontSize:
        this.settings.subtitleOverlayFontSize || "large",
      dictationMode: this.dictationMode,
      dictationLoopCount: parseFloat(this.settings.dictationLoopCount) || 0,
      dictationLoopGap: parseFloat(this.settings.dictationLoopGap) || 0.5,
      playlist: vaultFile
        ? this.buildPlaylist(vaultFile)
        : null,
      onNavigatePlaylist: async (file) => {
        const newUrl = this.app.vault.getResourcePath(file);
        await this.activateView(newUrl, this.editor, file, {
          alias: file.basename,
          sourceUrl: file.path,
          displayPath: file.path,
        });
      },
      isAudio: audio,
      forceNativePlayer: usedDirectUrl || isBilibiliDirectAttempt,
      audioUrl: directEntry && playbackTracks(directEntry).companion,
      isHls: directEntry?.mediaKind === 'hls',
    };
    leaf.setEphemeralState(state);
    void this.saveSettings();
  }

  // ---- Settings persistence ----
  //

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as PersistedSettingsData | null;
    if (data) {
      if (data.subtitleLibrary && Object.keys(data.subtitleLibrary).length > 0) {
        data.subtitleLibrary = {};
        await this.saveData({ ...data, subtitleLibrary: {} });
      }

    }
    this.settings = restorePluginSettings(data);
    // Apply user-defined media format lists to the shared module-level lists
    setMediaFormats(
      this.settings.videoFormats || DEFAULT_SETTINGS.videoFormats!,
      this.settings.audioFormats || DEFAULT_SETTINGS.audioFormats!,
    );
    await this.loadSubtitleIndexFromVault();
    await this.loadDirectUrlMapFromVault();
  }

  async saveSettings(): Promise<void> {
    const { subtitleLibrary: _subtitleLibrary, ...toSave } = this.settings;
    await this.saveData({
      ...toSave,
      urlStartTimeMap: Object.fromEntries(this.settings.urlStartTimeMap),
    });
  }
}

// ---- Modal Classes ----

class VaultMediaModal extends FuzzySuggestModal<TFile> {
  plugin: SmartMediaNotesPlugin;

  constructor(app: App, plugin: SmartMediaNotesPlugin) {
    super(app);
    this.plugin = plugin;
  }

  getItems(): TFile[] {
    return this.app.vault.getFiles().filter((file) => {
      const ext = file.extension.toLowerCase();
      return MEDIA_EXTENSIONS.includes(ext);
    });
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    const resourceUrl = this.app.vault.getResourcePath(file);
    void this.plugin.activateView(resourceUrl, this.plugin.editor, file, {
      alias: file.basename,
      sourceUrl: file.path,
      displayPath: file.path,
    });
  }
}

class LocalFileModal extends Modal {
  activateView: (
    url: string,
    editor: Editor | null,
    vaultFile?: TFile | null,
    mediaContext?: {
      alias?: string;
      sourceUrl?: string;
      displayPath?: string;
    },
  ) => void;
  editor: Editor | null;

  constructor(
    app: App,
    activateView: (
      url: string,
      editor: Editor | null,
      vaultFile?: TFile | null,
      mediaContext?: {
        alias?: string;
        sourceUrl?: string;
        displayPath?: string;
      },
    ) => void,
    editor: Editor | null,
  ) {
    super(app);
    this.activateView = activateView;
    this.editor = editor;
  }

  onOpen(): void {
    this.contentEl.addClass('smn-dialog');
    const { contentEl } = this;
    const input = contentEl.createEl("input");
    input.setAttribute("type", "file");
    const allFormats = [...MEDIA_EXTENSIONS];
    input.setAttribute(
      "accept",
      "video/*,audio/*," + allFormats.map(function(e: string) { return "." + e; }).join(","),
    );
    input.onchange = (e: Event) => {
      const target = e.target as HTMLInputElement;
      if (target.files?.[0]) {
        const file = target.files[0];
        const url = URL.createObjectURL(file);
        this.activateView(url, this.editor, null, {
          alias: file.name.replace(/\.[^.]+$/, ""),
          sourceUrl: file.name,
          displayPath: file.name,
        });
        this.close();
      }
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class SubtitleModal extends Modal {
  plugin: SmartMediaNotesPlugin;

  constructor(app: App, plugin: SmartMediaNotesPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    this.contentEl.addClass('smn-dialog');
    const { contentEl } = this;
    const targetUrl = this.plugin.getTargetUrl(this.plugin.editor!);
    const targetAlias = this.plugin.getTargetAlias(this.plugin.editor || undefined);
    contentEl.createEl("h3", { text: "Import subtitle file" });
    if (!targetUrl) {
      contentEl.createEl("p", {
        text: "Open a media file first, or select a playable URL in the editor before importing subtitles.",
      });
      return;
    }
    contentEl.createEl("p", {
      text: "Choose a .srt or .vtt file. Smart Media Notes will save a renamed copy in your vault subtitle folder.",
    });
    contentEl.createEl("p", {
      text: targetAlias
        ? `Current media: ${targetAlias}`
        : `Current media: ${this.plugin.currentMediaDisplayPath || targetUrl}`,
    });
    contentEl.createEl("p", {
      text: `Linked URL/path: ${targetUrl}`,
      cls: "smn-subtitle-modal-link",
    });
    const pickerRow = contentEl.createEl("div", { cls: "smn-subtitle-import-row" });
    const vaultButton = pickerRow.createEl("button", {
      cls: "smn-subtitle-import-button mod-cta",
      text: "Choose from vault",
    });
    const pickButton = pickerRow.createEl("button", {
      cls: "smn-subtitle-import-button",
      text: "Choose from device",
    });
    const pickedName = pickerRow.createEl("span", {
      cls: "smn-subtitle-import-name",
      text: "No file selected",
    });
    const input = contentEl.createEl("input");
    input.setAttribute("type", "file");
    input.setAttribute(
      "accept",
      ".srt,.vtt,text/vtt,application/x-subrip",
    );
    input.addClass("smn-hidden-file-input");
    let importing = false;
    const importFile = async (file: Pick<File, "name" | "text">): Promise<void> => {
      if (importing) return;
      importing = true;
      pickedName.setText(file.name);
      pickButton.disabled = true;
      vaultButton.disabled = true;
      try {
        await this.plugin.importSubtitlesForUrl(targetUrl, file);
        this.close();
      } catch (error) {
        console.error("Smart Media Notes: subtitle import failed", error);
        new Notice("Could not import that subtitle file. Please try again.");
      } finally {
        importing = false;
        pickButton.disabled = false;
        vaultButton.disabled = false;
      }
    };
    vaultButton.addEventListener("click", () => {
      if (importing) return;
      new VaultSubtitleModal(this.app, (file) => {
        void importFile({ name: file.name, text: () => this.app.vault.read(file) });
      }).open();
    });
    pickButton.addEventListener("click", () => { if (!importing) input.click(); });
    input.onchange = async (e: Event) => {
      const target = e.target as HTMLInputElement;
      const file = target.files?.[0];
      if (!file) return;
      await importFile(file);
      input.value = "";
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
