import { type App, type Editor, Modal } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import type { PodcastEpisode } from '../utils';

export class PodcastModal extends Modal {
  private revision = 0;

  constructor(app: App, private plugin: SmartMediaNotesPlugin, private feedUrl: string, private editor: Editor | null) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.addClass('smn-dialog');
    const revision = ++this.revision;
    const host = this.contentEl;
    host.empty(); host.addClass('smn-podcast-modal');
    const loading = host.createDiv({ cls: 'smn-podcast-loading' });
    loading.createDiv({ text: '🎙', cls: 'smn-podcast-loading-icon' });
    loading.createDiv({ text: 'Loading podcast feed...', cls: 'smn-podcast-loading-text' });
    loading.createDiv({ text: this.feedUrl, cls: 'smn-podcast-loading-url' });
    void this.loadFeed(revision);
  }

  private async loadFeed(revision: number): Promise<void> {
    let feed: { feedTitle: string; episodes: PodcastEpisode[]; error?: string | null };
    try { feed = await this.plugin.fetchPodcastEpisodes(this.feedUrl); }
    catch { feed = { feedTitle: '', episodes: [], error: 'Failed to load podcast feed. The server may block cross-origin requests.' }; }
    if (revision !== this.revision) return;
    const host = this.contentEl; host.empty();
    if (feed.error) {
      const error = host.createDiv({ cls: 'smn-podcast-error' });
      error.createDiv({ text: '⚠️', cls: 'smn-podcast-error-icon' });
      error.createEl('p', { text: feed.error, cls: 'smn-podcast-error-text' });
      error.createEl('button', { text: 'Retry', cls: 'smn-podcast-error-retry' }).addEventListener('click', () => this.onOpen());
      return;
    }
    const header = host.createDiv({ cls: 'smn-podcast-header' });
    header.createDiv({ text: '🎙 ' + feed.feedTitle, cls: 'smn-podcast-header-title' });
    header.createDiv({ text: feed.episodes.length + ' episodes', cls: 'smn-podcast-header-count' });
    const list = host.createDiv({ cls: 'smn-podcast-list' });
    feed.episodes.forEach((episode, i) => {
      const row = list.createDiv({ cls: 'smn-podcast-ep-row' });
      row.createDiv({ text: String(feed.episodes.length - i), cls: 'smn-podcast-ep-num' });
      const body = row.createDiv({ cls: 'smn-podcast-ep-body' });
      body.createDiv({ text: episode.title, cls: 'smn-podcast-ep-title' });
      const meta = body.createDiv({ cls: 'smn-podcast-ep-meta' });
      if (episode.date) {
        const date = new Date(episode.date);
        meta.createSpan({ text: Number.isNaN(date.getTime()) ? episode.date : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) });
      }
      if (episode.duration) meta.createSpan({ text: '⏱ ' + episode.duration });
      if (episode.description) body.createDiv({ text: episode.description, cls: 'smn-podcast-ep-desc' });
      row.addEventListener('click', () => { void this.openEpisode(feed.feedTitle, episode); });
    });
  }

  private async openEpisode(feedTitle: string, episode: PodcastEpisode): Promise<void> {
    this.close();
    this.editor?.replaceSelection('```timestamp-url\n' + episode.url + '\n```\n> 🎙 ' + feedTitle + ': ' + episode.title + '\n');
    await this.plugin.activateView(episode.url, this.editor, null, { alias: episode.title, sourceUrl: episode.url, displayPath: episode.url });
    await this.plugin.trackTimestamp(episode.url, { title: episode.title, sourceLabel: feedTitle, displayPath: episode.url });
    await this.plugin.refreshLibraryView();
  }

  onClose(): void { this.revision++; this.contentEl.empty(); }
}
