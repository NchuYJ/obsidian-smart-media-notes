import { createLibraryGroup, createLibrarySection, openLibrarySettings, type LibraryContext } from './ui';

export function renderRssSection(parent: HTMLElement, context: LibraryContext): void {
  const feeds = context.plugin.settings.rssSubscriptions.map(feed => typeof feed === 'string' ? { title: '', url: feed } : feed).filter(feed => feed?.url);
  const section = createLibrarySection(parent, 'RSS Subscriptions', feeds.length, context.state);
  if (!feeds.length) {
    const empty = section.createDiv({ cls: 'smn-library-section-hint', text: 'Add RSS feeds in settings.' });
    empty.addEventListener('click', () => openLibrarySettings(context)); return;
  }
  const list = section.createDiv({ cls: 'smn-library-scroll-list' });
  for (const feed of feeds) {
    const { details, body, status } = createLibraryGroup(list, { title: feed.title || feed.url, subtitle: feed.title ? feed.url : undefined, key: `feed:${feed.url}` }, context.state);
    let loaded = false;
    const load = async () => {
      if (!details.open || loaded || !details.isConnected) return;
      loaded = true; status.textContent = 'Loading…';
      try {
        const result = await context.plugin.fetchPodcastEpisodes(feed.url);
        if (!details.isConnected) return;
        body.empty();
        if (result.error) throw new Error(result.error);
        status.textContent = `${result.episodes.length} items`;
        if (!result.episodes.length) body.createDiv({ cls: 'smn-library-message', text: 'No playable items found.' });
        for (const ep of result.episodes) {
          const row = body.createDiv({ cls: 'smn-episode-row' });
          row.createDiv({ cls: 'smn-episode-title', text: ep.title || 'Untitled' });
          const meta = [ep.date ? new Date(ep.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '', ep.duration || ''].filter(Boolean);
          if (meta.length) row.createDiv({ cls: 'smn-library-item-meta', text: meta.join(' · ') });
          if (ep.description) row.createDiv({ cls: 'smn-library-item-description', text: ep.description });
          row.addEventListener('click', () => { void context.plugin.openLibraryMedia(ep.url, null, { title: ep.title, description: ep.description, sourceLabel: result.feedTitle || feed.title || feed.url }); });
        }
      } catch (error) {
        loaded = false; status.textContent = 'Unavailable'; body.empty();
        body.createDiv({ cls: 'smn-library-message', text: String(error) });
        const retry = body.createEl('button', { cls: 'smn-library-text-button', text: 'Retry' });
        retry.addEventListener('click', () => { void load(); });
      }
    };
    details.addEventListener('toggle', () => { void load(); });
    if (details.open) void load();
  }
}
