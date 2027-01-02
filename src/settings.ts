import { bilibiliModes, type BilibiliMode, type PlaybackOverride } from './media/playback';
import { App, Platform, PluginSettingTab, Setting } from "obsidian";
import type SmartMediaNotesPlugin from "./main";
import { SITE_OPTIONS, SITE_TIPS, YTDLP_BASE_ARGS, ytdlpArgs, type SitePreferences, type YtdlpSite } from './media/ytdlp';
import { displayBookSettings } from "./documents/integration";
import { DEFAULT_NOTE_ATTACHMENTS, displayNoteSettings } from "./notes/attachments";
import { displayStorageSettings } from "./storage/settings";
import { DEFAULT_VIDEO_FORMATS, DEFAULT_AUDIO_FORMATS, SubtitleCue } from "./utils";
import { DEFAULT_ANNOTATION_APPEARANCE, type AnnotationAppearance } from "./documents/annotationAppearance";

export interface TimestampEntry {
  url: string;
  displayPath: string;
  notePath: string;
  title: string;
  sourceLabel: string;
  tags: string[];
  lastOpened: number;
}

export interface SmartMediaNotesSettings extends AnnotationAppearance {
  noteAttachmentsFolder: string;
  manageNoteAttachments: boolean;
  voiceDeleteWithMarkdown: boolean;
  bookImportFolder: string;
  bookKeepSource: boolean;
  bookShowAnnotations: boolean;
  annotationHighlightSource: boolean;
  annotationCollapsedStyle: 'block' | 'line';
  bookAnnotationFolder: string;
  bookAnnotationAttachments: boolean;
  bookExportFolder: string;
  noteTitle: string;
  urlStartTimeMap: Map<string, number>;
  urlColor: string;
  timestampColor: string;
  urlTextColor: string;
  timestampTextColor: string;
  forwardSeek: string;
  backwardsSeek: string;
  recordingsFolder: string;
  subtitleTemplate: string;
  showSubtitleOverlay: boolean;
  showSubtitleBrowser: boolean;
  showMobileTimestampRail: boolean;
  showMobileTimestampRailPreview: boolean;
  timestampDisplayMode: string;
  subtitleOverlayFontSize: string; // small / medium / large / xlarge
  dictationLoopCount: string;     // Dictation repetitions: "0" = unlimited, or 1/2/3/5.
  dictationLoopGap: string;       // Gap between repetitions in seconds: "0.5" / "1" / "1.5" / "2".
  includeSubtitleWithTimestamp: boolean;
  timestampWithSubtitleTemplate: string;
  subtitleStorageFolder: string;
  rssSubscriptions: Array<{ title: string; url: string } | string>;
  mediaFolders: string[];
  videoFormats: string;
  audioFormats: string;
  bilibiliPlayback: BilibiliMode;
  bilibiliCookie: string;
  directPlayback: boolean;
  directPlaybackOverrides: Record<string, PlaybackOverride>;
  ytdlpPath: string;
  ytdlpQuality: string;
  ytdlpSitePreferences: SitePreferences;
  autoInsertLibraryNote: boolean;
  timestampCollection: TimestampEntry[];
  subtitleFileMap: Record<string, string>;
  subtitleLibrary: Record<string, SubtitleCue[]>;
}

export const DEFAULT_SETTINGS: Omit<SmartMediaNotesSettings, 'urlStartTimeMap'> = {
  ...DEFAULT_ANNOTATION_APPEARANCE,
  noteAttachmentsFolder: DEFAULT_NOTE_ATTACHMENTS,
  manageNoteAttachments: true,
  voiceDeleteWithMarkdown: true,
  bookImportFolder: 'Books',
  bookKeepSource: false,
  bookShowAnnotations: true,
  annotationHighlightSource: true,
  annotationCollapsedStyle: 'block',
  bookAnnotationFolder: 'annotation',
  bookAnnotationAttachments: true,
  bookExportFolder: 'Exports/Books',
  noteTitle: "",
  urlColor: "blue",
  timestampColor: "green",
  urlTextColor: "white",
  timestampTextColor: "white",
  forwardSeek: "10",
  backwardsSeek: "10",
  recordingsFolder: DEFAULT_NOTE_ATTACHMENTS + "/voice",
  subtitleTemplate: "> [!quote] {time}\n> {text}\n",
  showSubtitleOverlay: true,
  showSubtitleBrowser: true,
  showMobileTimestampRail: true,
  showMobileTimestampRailPreview: false,
  timestampDisplayMode: "time-subhead",
  subtitleOverlayFontSize: "large",
  dictationLoopCount: "0",
  dictationLoopGap: "0.5",
  includeSubtitleWithTimestamp: false,
  timestampWithSubtitleTemplate: "> {time} {text}\n",
  subtitleStorageFolder: DEFAULT_NOTE_ATTACHMENTS + '/subtitles',
  rssSubscriptions: [],
  mediaFolders: [],
  videoFormats: DEFAULT_VIDEO_FORMATS,
  audioFormats: DEFAULT_AUDIO_FORMATS,
  bilibiliPlayback: 'original',
  bilibiliCookie: "",
  directPlayback: true,
  directPlaybackOverrides: {},
  ytdlpPath: "yt-dlp",
  ytdlpQuality: "auto",
  ytdlpSitePreferences: {},
  autoInsertLibraryNote: false,
  timestampCollection: [],
  subtitleFileMap: {},
  subtitleLibrary: {},
};

const COLORS: Record<string, string> = {
  blue: "blue",
  red: "red",
  green: "green",
  yellow: "yellow",
  orange: "orange",
  purple: "purple",
  pink: "pink",
  grey: "grey",
  black: "black",
  white: "white",
};

const TIMES: Record<string, string> = {
  "5": "5", "10": "10", "15": "15", "20": "20", "25": "25",
  "30": "30", "35": "35", "40": "40", "45": "45", "50": "50",
  "55": "55", "60": "60", "65": "65", "70": "70", "75": "75",
  "80": "80", "85": "85", "90": "90", "95": "95", "100": "100",
  "105": "105", "110": "110", "115": "115", "120": "120",
};

const FONT_SIZES: Record<string, string> = {
  small: "Small (13px)",
  medium: "Medium (15px)",
  large: "Large (18px)",
  xlarge: "Extra Large (22px)",
};

const TIMESTAMP_DISPLAY_MODES: Record<string, string> = {
  time: "Time only",
  "time-subhead": "Time + subhead",
  subhead: "Subhead only",
};

const LOOP_COUNTS: Record<string, string> = {
  "0": "Infinite",
  "1": "1 time",
  "2": "2 times",
  "3": "3 times",
  "5": "5 times",
};

const LOOP_GAPS: Record<string, string> = {
  "0": "No gap",
  "0.5": "0.5 sec",
  "1": "1 sec",
  "1.5": "1.5 sec",
  "2": "2 sec",
};

const YTDLP_QUALITY_OPTIONS: Record<string, string> = {
  auto: "Auto (default)",
  best: "Best",
  "1080": "1080p or lower",
  "720": "720p or lower",
  "480": "480p or lower",
  "360": "360p or lower",
};

export class TimestampPluginSettingTab extends PluginSettingTab {
  plugin: SmartMediaNotesPlugin;
  private section = 'notes';

  constructor(app: App, plugin: SmartMediaNotesPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private displayYtdlpSites(container: HTMLElement): () => void {
    const panel = container.createEl('details', { cls: 'smn-ytdlp-sites' });
    panel.createEl('summary', { text: 'yt-dlp site settings' });
    let site: YtdlpSite = 'youtube';
    new Setting(panel)
      .setName('Website')
      .addDropdown(dropdown => dropdown.addOptions(SITE_OPTIONS).setValue(site)
        .onChange(value => { site = value as YtdlpSite; render(); }));
    const content = panel.createDiv();
    const render = () => {
      content.empty();
      const settings = this.plugin.settings;
      const tip = new Setting(content).setDesc(SITE_TIPS[site]);
      const active = settings.ytdlpSitePreferences?.[site] === true;
      const details = content.createEl('details');
      details.createEl('summary', { text: 'Default and recommended arguments' });
      const preview = details.createDiv({ cls: 'smn-ytdlp-preview' });
      const update = (enabled: boolean) => {
        preview.empty();
        preview.createDiv({ text: 'Shared arguments' });
        preview.createEl('code', { text: YTDLP_BASE_ARGS.join(' ') });
        for (const recommended of [false, true]) {
          const label = recommended ? 'Recommended' : 'SMN default';
          const selected = recommended === enabled;
          preview.createDiv({ text: selected ? label + ' · Active' : label, cls: selected ? 'is-active' : '' });
          const args = ytdlpArgs(site, settings.ytdlpQuality, recommended);
          preview.createEl('code', { text: '-f "' + args[args.length - 1] + '"' });
        }
      };
      tip.addToggle(toggle => toggle.setValue(active).setTooltip('Use recommended format for ' + SITE_OPTIONS[site])
        .onChange(async enabled => {
          settings.ytdlpSitePreferences = { ...settings.ytdlpSitePreferences, [site]: enabled };
          update(enabled);
          await this.plugin.saveSettings();
        }));
      tip.setName('Use recommended format for ' + SITE_OPTIONS[site]);
      update(active);
      content.createDiv({ cls: 'setting-item-description', text: 'Refresh saved links to apply changes.' });
    };
    render();
    return render;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const nav = containerEl.createDiv({ cls: 'smn-settings-nav', attr: { role: 'tablist', 'aria-label': 'Smart Media Notes settings' } });
    const panels = new Map<string, HTMLElement>(), buttons = new Map<string, HTMLButtonElement>();
    const select = (key: string) => {
      this.section = key;
      panels.forEach((panel, id) => { panel.hidden = id !== key; });
      buttons.forEach((button, id) => { button.setAttribute('aria-selected', String(id === key)); button.tabIndex = id === key ? 0 : -1; button.toggleClass('is-active', id === key); });
      if (key === 'storage') { const panel = panels.get('storage')!; panel.empty(); displayStorageSettings(panel, this.plugin); }
    };
    for (const [key, title] of [['notes', 'Markdown notes'], ['media', 'Video & audio'], ['subtitles', 'Subtitles & dictation'], ['books', 'Books'], ['storage', 'Storage']]) {
      if (key === 'books' && !Platform.isDesktopApp) continue;
      const button = nav.createEl('button', { text: title, attr: { role: 'tab', id: `smn-settings-tab-${key}`, 'aria-controls': `smn-settings-${key}` } });
      const panel = containerEl.createDiv({ attr: { id: `smn-settings-${key}`, role: 'tabpanel', 'aria-labelledby': `smn-settings-tab-${key}` } });
      panels.set(key, panel); buttons.set(key, button);
      button.addEventListener('click', () => select(key));
      button.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); const keys = [...buttons.keys()], position = keys.indexOf(key);
        const next = event.key === 'Home' ? keys[0] : event.key === 'End' ? keys[keys.length - 1] : keys[(position + (event.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length];
        select(next); buttons.get(next)!.focus();
      });
    }
    const mediaEl = panels.get('media')!, subtitleEl = panels.get('subtitles')!;
    displayNoteSettings(panels.get('notes')!, this.plugin);
    if (Platform.isDesktopApp) displayBookSettings(panels.get('books')!, this.plugin);
    new Setting(mediaEl).setName('Video and audio playback').setHeading();
    new Setting(subtitleEl).setName('Subtitles and dictation').setHeading();
    select(this.section);

    new Setting(mediaEl)
      .setName("Title")
      .setDesc("Inserted by the open video hotkey. Use <br> for a line break.")
      .addText((text) =>
        text
          .setPlaceholder("Enter title template.")
          .setValue(this.plugin.settings.noteTitle)
          .onChange(async (value) => {
            this.plugin.settings.noteTitle = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("URL Button Color")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(COLORS)
          .setValue(this.plugin.settings.urlColor)
          .onChange(async (value) => {
            this.plugin.settings.urlColor = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("URL Text Color")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(COLORS)
          .setValue(this.plugin.settings.urlTextColor)
          .onChange(async (value) => {
            this.plugin.settings.urlTextColor = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Timestamp Button Color")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(COLORS)
          .setValue(this.plugin.settings.timestampColor)
          .onChange(async (value) => {
            this.plugin.settings.timestampColor = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Timestamp Text Color")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(COLORS)
          .setValue(this.plugin.settings.timestampTextColor)
          .onChange(async (value) => {
            this.plugin.settings.timestampTextColor = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Forward time seek")
      .setDesc("Seconds per forward jump.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(TIMES)
          .setValue(this.plugin.settings.forwardSeek)
          .onChange(async (value) => {
            this.plugin.settings.forwardSeek = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Backwards time seek")
      .setDesc("Seconds per backward jump.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(TIMES)
          .setValue(this.plugin.settings.backwardsSeek)
          .onChange(async (value) => {
            this.plugin.settings.backwardsSeek = value;
            await this.plugin.saveSettings();
          }),
      );


    new Setting(subtitleEl)
      .setName("Subtitle note template")
      .setDesc("Use {time} and {text}.")
      .addTextArea((text) =>
        text
          .setPlaceholder("> [!quote] {time}\n> {text}")
          .setValue(this.plugin.settings.subtitleTemplate)
          .onChange(async (value) => {
            this.plugin.settings.subtitleTemplate =
              value || DEFAULT_SETTINGS.subtitleTemplate!;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(subtitleEl)
      .setName("Subtitle overlay")
      .setDesc("Show the current line during playback.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showSubtitleOverlay)
          .onChange(async (value) => {
            this.plugin.settings.showSubtitleOverlay = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(subtitleEl)
      .setName("Subtitle browser")
      .setDesc("Show the list below the player.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showSubtitleBrowser)
          .onChange(async (value) => {
            this.plugin.settings.showSubtitleBrowser = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Mobile timestamp rail")
      .setDesc("Show timestamps beside the player.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showMobileTimestampRail !== false)
          .onChange(async (value) => {
            this.plugin.settings.showMobileTimestampRail = value;
            if (!value) this.plugin.clearMobileTimestampRail();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Mobile timestamp note preview")
      .setDesc("Expand a timestamp to preview nearby text.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showMobileTimestampRailPreview === true)
          .onChange(async (value) => {
            this.plugin.settings.showMobileTimestampRailPreview = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Timestamp display format")
      .setDesc("Choose how to show #subhead labels.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(TIMESTAMP_DISPLAY_MODES)
          .setValue(this.plugin.settings.timestampDisplayMode || "time-subhead")
          .onChange(async (value) => {
            this.plugin.settings.timestampDisplayMode = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(subtitleEl)
      .setName("Subtitle overlay font size")
      .setDesc("Applies to video and audio.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(FONT_SIZES)
          .setValue(this.plugin.settings.subtitleOverlayFontSize || "large")
          .onChange(async (value) => {
            this.plugin.settings.subtitleOverlayFontSize = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(subtitleEl)
      .setName("Dictation loop count")
      .setDesc("Infinite repeats until you change sentences.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(LOOP_COUNTS)
          .setValue(this.plugin.settings.dictationLoopCount || "0")
          .onChange(async (value) => {
            this.plugin.settings.dictationLoopCount = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(subtitleEl)
      .setName("Dictation gap between repeats")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(LOOP_GAPS)
          .setValue(this.plugin.settings.dictationLoopGap || "0.5")
          .onChange(async (value) => {
            this.plugin.settings.dictationLoopGap = value;
            await this.plugin.saveSettings();
          }),
      );


    new Setting(mediaEl)
      .setName("RSS subscriptions")
      .setDesc("One URL or Title | URL per line.")
      .addTextArea((text) =>
        text
          .setPlaceholder(
            "Office Ladies | https://feeds.megaphone.fm/office-ladies",
          )
          .setValue(this.plugin.stringifyRssSubscriptions())
          .onChange(async (value) => {
            this.plugin.settings.rssSubscriptions =
              this.plugin.parseRssSubscriptions(value);
            await this.plugin.saveSettings();
            await this.plugin.refreshLibraryView();
          }),
      );

    new Setting(mediaEl)
      .setName("Video formats")
      .setDesc(
        "Comma-separated video file extensions (no dots).",
      )
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_VIDEO_FORMATS)
          .setValue(this.plugin.settings.videoFormats || DEFAULT_VIDEO_FORMATS)
          .onChange(async (value) => {
            this.plugin.settings.videoFormats = value || DEFAULT_VIDEO_FORMATS;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Audio formats")
      .setDesc(
        "Comma-separated audio file extensions (no dots).",
      )
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_AUDIO_FORMATS)
          .setValue(this.plugin.settings.audioFormats || DEFAULT_AUDIO_FORMATS)
          .onChange(async (value) => {
            this.plugin.settings.audioFormats = value || DEFAULT_AUDIO_FORMATS;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("Bilibili playback")
      .setDesc("Default for pasted links and saved items without an override.")
      .addDropdown(dropdown => dropdown.addOptions(bilibiliModes).setValue(this.plugin.settings.bilibiliPlayback)
        .onChange(async value => {
          this.plugin.settings.bilibiliPlayback = value as BilibiliMode;
          await this.plugin.saveSettings();
          await this.plugin.refreshLibraryView();
        }));

    new Setting(mediaEl)
      .setName("Bilibili cookie")
      .setDesc("Only for Cookie playback. Stored in plugin data. Keep private.")
      .addText((text) => {
        text.inputEl.type = "password";
        text
          .setPlaceholder("SESSDATA=...; bili_jct=...")
          .setValue(this.plugin.settings.bilibiliCookie || "")
          .onChange(async (value) => {
            this.plugin.settings.bilibiliCookie = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(mediaEl)
      .setName("Use cached direct URLs")
      .setDesc("Links can expire or fail on another network.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.directPlayback)
          .onChange(async (value) => {
            this.plugin.settings.directPlayback = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(mediaEl)
      .setName("yt-dlp executable path")
      .setDesc("Desktop only. Enter a command or full path.")
      .addText((text) =>
        text
          .setPlaceholder("yt-dlp")
          .setValue(this.plugin.settings.ytdlpPath || "yt-dlp")
          .onChange(async (value) => {
            this.plugin.settings.ytdlpPath = value.trim() || "yt-dlp";
            await this.plugin.saveSettings();
          }),
      );

    let updateSitePreview: (() => void) | undefined;
    new Setting(mediaEl)
      .setName("Direct URL quality")
      .setDesc("Maximum video height for yt-dlp.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(YTDLP_QUALITY_OPTIONS)
          .setValue(this.plugin.settings.ytdlpQuality || "auto")
          .onChange(async (value) => {
            this.plugin.settings.ytdlpQuality = value;
            updateSitePreview?.();
            await this.plugin.saveSettings();
          }),
      );

    if (Platform.isDesktopApp) updateSitePreview = this.displayYtdlpSites(mediaEl);

    new Setting(mediaEl)
      .setName("Media folders")
      .setDesc("One vault folder or Windows path per line.")
      .addTextArea((text) =>
        text
          .setPlaceholder(
            "Attachments/audio\nEnglish/listening and saying\nC:\\Users\\YourName\\Music",
          )
          .setValue((this.plugin.settings.mediaFolders || []).join("\n"))
          .onChange(async (value) => {
            this.plugin.settings.mediaFolders = value
              .split("\n")
              .map((line) => line.trim())
              .filter((line) => line.length > 0);
            await this.plugin.saveSettings();
            await this.plugin.refreshLibraryView();
          }),
      );

    new Setting(mediaEl)
      .setName("Auto insert library note")
      .setDesc("Insert the source and timestamp-url when opening a library item.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoInsertLibraryNote)
          .onChange(async (value) => {
            this.plugin.settings.autoInsertLibraryNote = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(subtitleEl)
      .setName("Include subtitle with timestamp")
      .setDesc("Append the current subtitle.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.includeSubtitleWithTimestamp)
          .onChange(async (value) => {
            this.plugin.settings.includeSubtitleWithTimestamp = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(subtitleEl)
      .setName("Timestamp + subtitle template")
      .setDesc("Use {time} and {text} below the timestamp.")
      .addTextArea((text) =>
        text
          .setPlaceholder("> {time} {text}")
          .setValue(this.plugin.settings.timestampWithSubtitleTemplate)
          .onChange(async (value) => {
            this.plugin.settings.timestampWithSubtitleTemplate =
              value || DEFAULT_SETTINGS.timestampWithSubtitleTemplate!;
            await this.plugin.saveSettings();
          }),
      );
  }
}
