import { MarkdownView, Notice, Platform, TFile } from 'obsidian';
import { isBilibiliUrl, isHlsUrl, isYouTubeUrl } from '../utils';
import { createLibrarySection, type LibraryContext } from './ui';
import { bilibiliMode, bilibiliModes, trackModes, type TrackMode } from '../media/playback';

function renderChoice<T extends string>(row: HTMLElement, context: LibraryContext, name: string,
  options: Record<T, string>, current: T, save: (mode: T) => Promise<void>) {
  const group = row.createDiv({ cls: 'smn-format-picker' });
  group.addEventListener('click', event => event.stopPropagation());
  const label = group.createEl('label');
  label.createSpan({ text: name });
  const select = label.createEl('select', { cls: 'dropdown', attr: { 'aria-label': name } });
  for (const value of Object.keys(options) as T[]) select.createEl('option', { value, text: options[value] });
  select.value = current;
  select.addEventListener('change', async () => {
    select.disabled = true;
    try { await save(select.value as T); }
    catch (error) { new Notice(error instanceof Error ? error.message : 'Could not save playback settings.'); }
    finally { await context.plugin.refreshLibraryView(); }
  });
}

function renderFormats(row: HTMLElement, context: LibraryContext, url: string, ready: boolean,
  menu: ReturnType<LibraryContext['plugin']['getDirectFormats']>) {
  if (!menu) return;
  const group = row.createDiv({ cls: 'smn-format-picker' });
  group.addEventListener('click', event => event.stopPropagation());
  const makeSelect = (name: string, choices: { label: string }[], current: number) => {
    const field = group.createEl('label');
    field.createSpan({ text: name });
    const picker = field.createEl('select', { cls: 'dropdown', attr: { 'aria-label': name } });
    if (current < 0) picker.createEl('option', { text: 'Choose a format', value: '' }).disabled = true;
    choices.forEach((choice, index) => {
      picker.createEl('option', { text: choice.label, value: String(index) });
    });
    picker.value = current < 0 ? '' : String(current);
    picker.title = choices[current]?.label ?? name;
    return picker;
  };
  const video = makeSelect('Format', menu.videos, ready ? menu.selected : -1);
  const audio = ready && menu.videos[menu.selected]?.kind === 'split'
    ? makeSelect('Audio', menu.audio, Math.max(0, menu.sound))
    : null;
  const apply = async () => {
    const index = video.value === '' ? menu.selected : Number(video.value);
    const track = menu.videos[index];
    if (!track) return;
    video.disabled = true;
    if (audio) audio.disabled = true;
    try {
      const sound = track.kind === 'split' ? menu.audio[Number(audio?.value ?? 0)] : undefined;
      await context.plugin.selectDirectFormat(url, track.url, sound?.url);
    } catch {
      new Notice('Could not save this format. Refresh and try again.');
    } finally {
      await context.plugin.refreshLibraryView();
    }
  };
  video.addEventListener('change', () => void apply());
  audio?.addEventListener('change', () => void apply());
}

export async function renderSavedMediaSection(parent: HTMLElement, context: LibraryContext): Promise<void> {
  const collection = (context.plugin.settings.timestampCollection || []) as Array<{
    url: string;
    displayPath: string;
    notePath: string;
    title: string;
    sourceLabel: string;
    tags: string[];
    lastOpened: number;
  }>;

  const section = createLibrarySection(parent, 'Saved Media', collection.length, context.state);

  if (!collection.length) {
    section.createEl("div", {
      cls: "smn-library-section-hint",
      text: "Open a timestamp-url block or media file once, and it will appear here for quick access.",
    });
    return;
  }

  // ---- Collect all unique tags for filter bar ----
  const allTags = [...new Set(collection.reduce((acc, e) => acc.concat(e.tags), ([] as string[])))].sort();
  const activeFilterTags = context.state.savedMediaFilterTags;
  const hasFilter = activeFilterTags.length > 0;

  // Tag filter bar — integrated into the summary row
  if (allTags.length) {
    const filterBar = section.createEl("div", {
      cls: "smn-library-filter-bar",
    });
    const allPill = filterBar.createEl("span", { text: "All" });
    allPill.addClass("smn-library-filter-pill");
    allPill.toggleClass("is-active", !hasFilter);
    allPill.addEventListener("click", () => {
      context.state.savedMediaFilterTags = [];
      void context.render();
    });
    allTags.forEach((tag) => {
      const isActive = activeFilterTags.includes(tag);
      const pill = filterBar.createEl("span", { text: tag });
      pill.addClass("smn-library-filter-pill");
      pill.toggleClass("is-active", isActive);
      pill.addEventListener("click", () => {
        if (activeFilterTags.includes(tag)) {
          context.state.savedMediaFilterTags = activeFilterTags.filter(t => t !== tag);
        } else {
          context.state.savedMediaFilterTags = [...activeFilterTags, tag];
        }
        void context.render();
      });
    });
  }
  // Sort newest first
  const sorted = [...collection].sort((a, b) => b.lastOpened - a.lastOpened);
  const filtered = hasFilter
    ? sorted.filter((e) => activeFilterTags.every(t => e.tags.includes(t)))
    : sorted;

  if (!filtered.length) {
    section.createEl("div", {
      text: hasFilter
        ? `No saved media tagged "${activeFilterTags.join(", ")}".`
        : "No saved media found.",
      cls: 'smn-library-section-hint',
    });
    return;
  }

  for (const entry of filtered) {
    const subtitlePath = context.plugin.getSubtitlePathForMedia(entry.url);
    const timestampNodes = await context.plugin.getTimestampEntriesForNote(
      entry.notePath,
      entry.url,
      entry.displayPath,
    );
    if (!parent.isConnected) return;
    const row = section.createEl("div", {
      cls: "smn-saved-entry",
    });

    // Title line
    const titleRow = row.createEl("div", {
      cls: "smn-saved-entry-title-row",
    });
    titleRow.createEl("span", {
      cls: "smn-saved-entry-title",
      text: entry.title || entry.displayPath,
    });

    titleRow.createEl("span", {
      cls: "smn-source-chip",
      text: getMediaKindLabel(entry.url, entry.sourceLabel),
    });

    // Remove button
    const removeBtn = titleRow.createEl("span", {
      text: "\u2715",
      title: "Remove from collection",
      cls: "smn-saved-entry-remove",
    });
    removeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const coll = context.plugin.settings.timestampCollection || [];
      const pos = coll.findIndex(
        (item) => item.url === entry.url && item.notePath === entry.notePath
      );
      if (pos >= 0) {
        coll.splice(pos, 1);
        context.plugin.settings.timestampCollection = coll;
        void context.plugin.saveSettings();
        void context.render();
      }
    });

    // Sub-info line — source + note name + date with proper spacing
    const infoLine = row.createEl("div", {
      cls: "smn-saved-entry-info",
    });
    if (entry.sourceLabel) {
      infoLine.createEl("span", {
        text: entry.sourceLabel,
        cls: 'smn-library-meta-part',
      });
      infoLine.createEl("span", { text: "·", cls: 'smn-library-meta-divider' });
    }
    if (entry.notePath) {
      const noteLink = infoLine.createEl("span", {
        text: entry.notePath.split("/").pop()?.replace(/\.md$/i, "") || "",
        cls: 'smn-library-note-link',
      });
      noteLink.addEventListener("click", (e) => {
        e.stopPropagation();
        const file = context.app.vault.getAbstractFileByPath(entry.notePath);
        if (file instanceof TFile) {
          void context.app.workspace.getLeaf().openFile(file);
        }
      });
      infoLine.createEl("span", { text: "·", cls: 'smn-library-meta-divider' });
    }
    const d = new Date(entry.lastOpened);
    infoLine.createEl("span", {
      text: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      cls: 'smn-library-meta-part',
    });

    const subtitleLine = row.createEl("div", {
      cls: subtitlePath ? "smn-subtitle-status has-subtitle" : "smn-subtitle-status is-missing",
    });
    subtitleLine.createEl("span", {
      cls: "smn-subtitle-status-text",
      text: subtitlePath ? "CC " + subtitlePath : "CC No subtitle linked",
    });
    const subtitleInput = subtitleLine.createEl("input");
    subtitleInput.setAttribute("type", "file");
    subtitleInput.setAttribute("accept", ".srt,.vtt,text/vtt,application/x-subrip");
    subtitleInput.addClass("smn-hidden-file-input");
    const uploadSubtitleBtn = subtitleLine.createEl("button", {
      cls: "smn-saved-subtitle-upload",
      text: subtitlePath ? "Update" : "Upload",
      title: subtitlePath ? "Update subtitles for this media" : "Upload subtitles for this media",
    });
    uploadSubtitleBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      subtitleInput.click();
    });
    subtitleInput.addEventListener("click", (event) => event.stopPropagation());
    subtitleInput.onchange = async (event: Event) => {
      event.stopPropagation();
      const target = event.target as HTMLInputElement;
      const file = target.files?.[0];
      if (!file) return;
      uploadSubtitleBtn.disabled = true;
      uploadSubtitleBtn.setText("Saving...");
      await context.plugin.importSubtitlesForMedia(entry.url, file, {
        alias: entry.title || entry.displayPath,
        sourceUrl: entry.displayPath || entry.url,
        displayPath: entry.displayPath || entry.url,
      });
      await context.plugin.refreshLibraryView();
      new Notice("Subtitles saved for this media.");
    };

    if (/^https?:\/\//i.test(entry.url)) {
      const directStatus = context.plugin.getDirectUrlStatus(
        entry.url,
        entry.displayPath,
      );
      const directAvailable = directStatus.state === "ready";
      const overrides = context.plugin.settings.directPlaybackOverrides ?? {};
      const override = overrides[entry.url];
      const useDirect = directAvailable && (override ?? true);
      const bili = isBilibiliUrl(entry.url);
      const fallback = context.plugin.settings.bilibiliPlayback || 'original';
      const source = bili ? bilibiliMode(fallback, override) : undefined;
      const saveMode = async (mode: boolean | 'cookie' | undefined) => {
        const next = { ...overrides };
        if (mode === undefined) delete next[entry.url];
        else next[entry.url] = mode;
        context.plugin.settings.directPlaybackOverrides = next;
        try { await context.plugin.saveSettings(); }
        catch { context.plugin.settings.directPlaybackOverrides = overrides; throw Error('Could not save playback settings.'); }
      };
      if (source) {
        renderChoice(row, context, 'Source', { default: `Default · ${bilibiliModes[fallback]}`, ...bilibiliModes },
          override === undefined ? 'default' : source,
          mode => saveMode(mode === 'default' ? undefined : mode === 'cookie' ? mode : mode === 'ytdlp'));
      }
      if (!source || source === 'ytdlp') {
        const menu = context.plugin.getDirectFormats(entry.url);
        const directLine = row.createEl("div", {
          cls: `smn-direct-url-status is-${directStatus.state}`,
        });
        directLine.createEl("span", {
          cls: "smn-direct-url-status-text",
          text: bili ? `yt-dlp · ${directStatus.state}` : directAvailable && menu ? 'Direct link ready' : directStatus.label,
          title: directStatus.label,
        });
        if (!bili) {
          const modeBtn = directLine.createEl("button", {
            cls: useDirect
              ? "smn-direct-url-mode is-direct"
              : "smn-direct-url-mode is-original",
            text: useDirect ? "Direct" : "Original",
            title: directAvailable
              ? "Toggle whether this saved item opens with the cached direct URL or the original page URL"
              : "Resolve a direct URL before using direct mode",
          });
          modeBtn.disabled = !directAvailable;
          modeBtn.addEventListener("click", async (event) => {
            event.stopPropagation();
            try { await saveMode(!useDirect); }
            catch { new Notice('Could not save playback settings.'); }
            await context.plugin.refreshLibraryView();
          });
        }
        renderFormats(row, context, entry.url, directAvailable, menu);
        const tracks = context.plugin.getTrackMode(entry.url);
        if (tracks) renderChoice<TrackMode>(row, context, 'Tracks', trackModes, tracks,
          mode => context.plugin.selectTrackMode(entry.url, mode));
        const resolveBtn = directLine.createEl("button", {
          cls: "smn-direct-url-resolve",
          text: directStatus.state === "ready" ? "Refresh" : "Resolve",
          title: Platform.isMobileApp ? "Refresh direct URLs on desktop"
            : 'Resolve this link with yt-dlp on desktop',
        });
        resolveBtn.disabled = Platform.isMobileApp;
        resolveBtn.addEventListener("click", async (event) => {
          event.stopPropagation();
          resolveBtn.disabled = true;
          resolveBtn.setText("Resolving...");
          try {
            await context.plugin.resolveAndSaveDirectUrl(entry.url);
            await context.plugin.refreshLibraryView();
          } finally {
            resolveBtn.disabled = Platform.isMobileApp;
            resolveBtn.setText(directStatus.state === "ready" ? "Refresh" : "Resolve");
          }
        });
      }
    }

    // Tags
    const tagRow = row.createEl("div", {
      cls: "smn-saved-entry-tags",
    });
    entry.tags.forEach((tag) => {
      const pill = tagRow.createEl("span", {
        text: tag,
        cls: "smn-tag-pill",
      });
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        const current = (context.state.savedMediaFilterTags || []) as string[];
        context.state.savedMediaFilterTags = current.includes(tag)
          ? current.filter(t => t !== tag)
          : [...current, tag];
        void context.render();
      });
    });

    const openMedia = () => context.plugin.openLibraryMedia(entry.url, null, {
      title: entry.title,
      sourceLabel: entry.sourceLabel,
      displayPath: entry.displayPath,
    }, {
      skipInsert: true,
      directPlaybackOverride: context.plugin.settings.directPlaybackOverrides?.[entry.url] ??
        (isBilibiliUrl(entry.url) ? undefined : true),
    });
    if (timestampNodes.length) {
      const timestampGroupKey = `${entry.url}|${entry.notePath}`;
      const nodesDetails = row.createEl("details", { cls: "smn-saved-timestamp-details" });
      const expandedTimestampGroups = context.state.expandedTimestampGroups;
      if (expandedTimestampGroups.has(timestampGroupKey)) nodesDetails.open = true;
      nodesDetails.addEventListener("click", (event) => {
        event.stopPropagation();
      });
      nodesDetails.addEventListener("toggle", () => {
        if (nodesDetails.open) expandedTimestampGroups.add(timestampGroupKey);
        else expandedTimestampGroups.delete(timestampGroupKey);
      });
      const nodesSummary = nodesDetails.createEl("summary", { cls: "smn-saved-timestamp-summary" });
      nodesSummary.createEl("span", { text: "Timestamps" });
      nodesSummary.createEl("span", { text: String(timestampNodes.length) });
      const nodesRow = nodesDetails.createEl("div", { cls: "smn-saved-timestamp-nodes" });
      timestampNodes.forEach((node) => {
        const chip = nodesRow.createEl("button", {
          cls: "smn-saved-timestamp-node",
          text: node.label,
          title: node.subhead ? `${node.time} ${node.subhead}` : node.time,
        });
        chip.addEventListener("click", async (event) => {
          event.stopPropagation();
          expandedTimestampGroups.add(timestampGroupKey);
          context.plugin.settings.urlStartTimeMap.set(entry.url, node.seconds);
          await context.plugin.saveSettings();
          await openMedia();
          window.setTimeout(() => context.plugin.seekToTimestamp(node.seconds), 350);
        });
      });
    }

    // Click row to jump to note and open media
    row.addEventListener("click", async () => {
      const noteFile = context.app.vault.getAbstractFileByPath(entry.notePath);
      if (noteFile instanceof TFile) {
        // Find the timestamp-url block line
        let cursorLine = 0;
        try {
          const content = await context.app.vault.read(noteFile);
          const lines = content.split("\n");
          let inBlock = false;
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].trim() === "```timestamp-url") {
              inBlock = true;
              continue;
            }
            if (inBlock && lines[i].trim() === "```") {
              inBlock = false;
              continue;
            }
            if (inBlock) {
              const blockLine = lines[i].trim();
              const parsed = blockLine.includes("|")
                ? blockLine.substring(blockLine.indexOf("|") + 1).trim()
                : blockLine;
              if (parsed === entry.url || parsed === entry.displayPath || blockLine.includes(entry.url)) {
                cursorLine = i - 1; // jump to ```timestamp-url header
                break;
              }
            }
          }
        } catch (_) { /* ignore */ }
        const leaf = context.app.workspace.getLeaf() ?? context.app.workspace.getMostRecentLeaf();
        if (!leaf) return;
        await leaf.openFile(noteFile);
        // Set cursor after view is ready
        const view = leaf.view;
        if (view instanceof MarkdownView) {
          view.editor.setCursor({ line: cursorLine, ch: 0 });
          view.editor.scrollIntoView({ from: { line: cursorLine, ch: 0 }, to: { line: cursorLine, ch: 0 } }, true);
        }
      }
      await openMedia();
    });
  }
}

function getMediaKindLabel(url: string, sourceLabel?: string): string {
  if (isBilibiliUrl(url)) return "Bilibili";
  if (isYouTubeUrl(url)) return "YouTube";
  if (isHlsUrl(url)) return "HLS";
  if (sourceLabel) return sourceLabel;
  return /^https?:\/\//i.test(url) ? "URL" : "Vault";
}
