import { Notice, Platform, setIcon, type TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { BookExportModal } from '../documents/manage';
import { chapterAnnotations } from '../documents/libraryAnnotations';
import { refreshBookReading } from '../documents/reading';
import { createLibrarySection, type LibraryState } from './ui';
import { bookCatalog } from '../documents/catalog';

const label = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export async function renderBookLibrary(host: HTMLElement, plugin: SmartMediaNotesPlugin, state?: LibraryState): Promise<void> {
  const catalog = bookCatalog(plugin), { files, fields } = catalog;
  const books = files.filter(file => fields.get(file)?.['smn-role'] === 'index');
  const chapters = new Map<TFile, TFile[]>();
  for (const file of files) {
    const data = fields.get(file)!, id = data['smn-document-id'];
    if (data['smn-role'] !== 'body' || typeof id !== 'string' || !id) continue;
    try {
      const index = catalog.indexFor(file); if (!index) continue;
      if (!chapters.has(index)) chapters.set(index, []); chapters.get(index)!.push(file);
    } catch { /* Ambiguous chapters cannot safely belong to either book. */ }
  }
  const section = createLibrarySection(host, 'Books', books.length, state, true);
  if (!books.length) section.createDiv({ cls: 'smn-library-section-hint', text: 'No imported books yet.' });
  for (const file of books.sort((a, b) => a.path.localeCompare(b.path))) {
    const data = fields.get(file)!;
    const row = section.createEl('details', { cls: 'smn-book-library-entry' });
    row.open = state?.bookNotes.has(file.path) ?? false;
    row.addEventListener('toggle', () => {
      if (!row.isConnected || !state) return;
      if (row.open) state.bookNotes.add(file.path); else state.bookNotes.delete(file.path);
    });
    const heading = row.createEl('summary', { cls: 'smn-book-library-heading' });
    const link = heading.createEl('a', { cls: 'smn-library-item-title', text: String(data['smn-title'] || file.basename), href: file.path });
    link.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      void plugin.app.workspace.openLinkText(file.path, '', true).catch(error => new Notice(String(error)));
    });
    const status = heading.createSpan({ cls: 'smn-book-annotation-badge', text: '…', attr: { role: 'status' } });
    if (Platform.isDesktopApp) {
    const exportButton = heading.createEl('button', { cls: 'smn-library-icon-button', attr: { type: 'button', 'aria-label': 'Export book', title: 'Export book' } });
    setIcon(exportButton, 'book-up');
    exportButton.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); new BookExportModal(plugin, file).open(); });
    }
    const annotations = row.createDiv({ cls: 'smn-book-annotation-list' });
    const totals = annotations.createDiv({ cls: 'smn-library-item-meta' });
    const links = annotations.createEl('ul');
    let count = 0, annotated = 0, recordings = 0, images = 0, failures = 0, processed = 0;
    const bodies = (chapters.get(file) || []).sort((a, b) =>
      (Number(fields.get(a)?.['smn-order']) || 0) - (Number(fields.get(b)?.['smn-order']) || 0) || a.path.localeCompare(b.path, undefined, { numeric: true }));
    for (const chapter of bodies) {
      if (!host.isConnected) return;
      try {
        const info = await chapterAnnotations(plugin, chapter);
        if (!host.isConnected) return;
        if (!info.count) continue;
        count += info.count; annotated++; recordings += info.recordings; images += info.images;
        const item = links.createEl('li');
        const open = item.createEl('a', { text: String(fields.get(chapter)?.['smn-chapter'] || chapter.basename), href: chapter.path });
        item.createSpan({ cls: 'smn-library-item-meta', text: label(info.count, 'note') });
        item.createEl('p', { text: info.preview, cls: 'smn-book-annotation-preview' });
        open.addEventListener('click', event => {
          event.preventDefault();
          void (async () => {
            if (plugin.settings.bookShowAnnotations === false) { plugin.settings.bookShowAnnotations = true; refreshBookReading(plugin); await plugin.saveSettings(); }
            await plugin.app.workspace.openLinkText(chapter.path, '', true, { eState: { line: info.firstLine } });
          })().catch(error => new Notice(String(error)));
        });
      } catch { failures++; }
      finally { if (++processed % 40 === 0) await new Promise(resolve => setTimeout(resolve, 0)); }
    }
    if (!host.isConnected) return;
    status.textContent = `${label(count, 'note')}${failures ? ' · incomplete' : ''}`;
    totals.textContent = [label(annotated, 'chapter'), recordings ? label(recordings, 'recording') : '', images ? label(images, 'image') : ''].filter(Boolean).join(' · ');
    if (!count && !failures) links.createEl('li', { text: 'No marked reading notes yet.' });
    if (failures) links.createEl('li', { text: `${label(failures, 'chapter')} could not be read. Counts are incomplete.` });
  }
}
