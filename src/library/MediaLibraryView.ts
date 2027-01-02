import { ItemView, Notice, type TFile, type WorkspaceLeaf } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { invalidateAnnotationSummary } from '../documents/libraryAnnotations';
import { renderBookLibrary } from './books';
import { renderSavedMediaSection } from './savedMedia';
import { renderSubtitleSection } from './subtitles';
import { renderRssSection } from './feeds';
import { renderFolderSection } from './folders';
import { createLibraryState, type LibraryContext } from './ui';

export const LIBRARY_VIEW = 'smart-media-library-view';

export class MediaLibraryView extends ItemView implements LibraryContext {
  readonly state = createLibraryState();
  private generation = 0;
  constructor(leaf: WorkspaceLeaf, readonly plugin: SmartMediaNotesPlugin) { super(leaf); }
  getViewType(): string { return LIBRARY_VIEW; }
  getDisplayText(): string { return 'Media Library'; }
  getIcon(): string { return 'library'; }

  async onOpen(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void this.render().catch(error => new Notice(String(error))); }, 350);
    };
    this.register(() => { this.generation++; if (timer) clearTimeout(timer); });
    this.registerEvent(this.app.vault.on('create', schedule));
    this.registerEvent(this.app.vault.on('delete', schedule));
    this.registerEvent(this.app.vault.on('rename', schedule));
    const changed = (file: TFile) => {
      invalidateAnnotationSummary(file);
      if (this.app.metadataCache.getFileCache(file)?.frontmatter?.['smn-document-id']) schedule();
    };
    this.registerEvent(this.app.metadataCache.on('changed', changed));
    this.registerEvent(this.app.workspace.on('editor-change', (_editor, info) => { if (info.file) changed(info.file); }));
    await this.render();
  }

  async render(): Promise<void> {
    const generation = ++this.generation;
    const container = this.contentEl;
    const scroll = container.querySelector('.smn-library-wrap')?.scrollTop || 0;
    container.empty(); container.addClass('smn-library-container');
    const wrap = container.createDiv({ cls: 'smn-library-wrap' });
    const header = wrap.createDiv({ cls: 'smn-library-header' });
    header.createDiv({ cls: 'smn-library-title', text: 'Media Library' });
    const refresh = header.createEl('button', { cls: 'smn-library-header-action', text: 'Refresh', attr: { title: 'Refresh library and synced indexes' } });
    refresh.addEventListener('click', () => {
      refresh.disabled = true; refresh.textContent = 'Refreshing…';
      void (async () => {
        try { await this.plugin.reconcileTimestampCollection(); await this.plugin.reconcileSubtitleIndex(); await this.render(); }
        catch (error) { new Notice(String(error)); refresh.disabled = false; refresh.textContent = 'Refresh'; }
      })();
    });
    // Reserve section positions before async reads so every refresh keeps the same order.
    const jobs = [
      (host: HTMLElement) => renderBookLibrary(host, this.plugin, this.state),
      (host: HTMLElement) => renderSavedMediaSection(host, this),
      (host: HTMLElement) => renderSubtitleSection(host, this),
      (host: HTMLElement) => renderRssSection(host, this),
      (host: HTMLElement) => renderFolderSection(host, this),
    ].map(async render => {
      const host = wrap.createDiv();
      try { await render(host); }
      catch (error) { if (host.isConnected) host.createDiv({ cls: 'smn-library-section-hint', text: `Could not load this section: ${String(error)}` }); }
    });
    await Promise.all(jobs);
    if (generation === this.generation) wrap.scrollTop = scroll;
  }
}
