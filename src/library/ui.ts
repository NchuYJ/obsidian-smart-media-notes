import type { App } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';

export interface LibraryState {
  sections: Map<string, boolean>;
  bookNotes: Set<string>;
  savedMediaFilterTags: string[];
  expandedTimestampGroups: Set<string>;
}
export interface LibraryContext {
  plugin: SmartMediaNotesPlugin;
  app: App;
  state: LibraryState;
  render(): Promise<void>;
}
export function createLibraryState(): LibraryState {
  return { sections: new Map(), bookNotes: new Set(), savedMediaFilterTags: [], expandedTimestampGroups: new Set() };
}

/** Shared section chrome for books, saved media, subtitles, feeds and folders. */
export function createLibrarySection(parent: HTMLElement, title: string, count: number, state?: LibraryState, defaultOpen = false): HTMLDetailsElement {
  const section = parent.createEl('details', { cls: 'smn-library-section-block' });
  section.open = state?.sections.get(title) ?? defaultOpen;
  const summary = section.createEl('summary', { cls: 'smn-library-section-summary' });
  summary.createSpan({ text: title });
  summary.createSpan({ text: String(count), cls: 'smn-library-count' });
  section.addEventListener('toggle', () => { if (section.isConnected) state?.sections.set(title, section.open); });
  return section;
}

export function openLibrarySettings(context: LibraryContext): void {
  const setting = (context.app as App & { setting?: { open(): void; openTabById(id: string): void } }).setting;
  setting?.open(); setting?.openTabById(context.plugin.manifest.id);
}

export function createLibraryGroup(parent: HTMLElement, options: { title: string; subtitle?: string; key: string }, state: LibraryState) {
  const details = parent.createEl('details', { cls: 'smn-library-details' });
  details.open = state.sections.get(options.key) ?? false;
  details.addEventListener('toggle', () => { if (details.isConnected) state.sections.set(options.key, details.open); });
  const summary = details.createEl('summary', { cls: 'smn-library-summary' });
  const left = summary.createDiv({ cls: 'smn-library-summary-left' });
  left.createDiv({ cls: 'smn-library-summary-title', text: options.title });
  if (options.subtitle) left.createDiv({ cls: 'smn-library-summary-sub', text: options.subtitle });
  const status = summary.createDiv({ cls: 'smn-library-summary-status' });
  const body = details.createDiv({ cls: 'smn-library-body' });
  return { details, body, status };
}
