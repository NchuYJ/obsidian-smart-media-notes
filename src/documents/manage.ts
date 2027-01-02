import { FuzzySuggestModal, MarkdownView, Modal, Notice, Platform, Setting, TFile, type TextComponent } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { buildBookEpub, markdownArchive, markdownResourceLinks, type ExportBook, type ExportChapter } from './export';
import { resolveEntry } from './epub';
import { safeName, vaultPath } from './types';
import { onlyAnnotations, withoutAnnotations } from './annotations';
import { parseVoiceReference } from '../voice/database';
import { portableVoiceMarkdown } from '../voice/markdown';
import { bookCatalog } from './catalog';
import { chooseExportPath, writeExternalExport } from './externalExport';

const meta = (plugin: SmartMediaNotesPlugin, file: TFile) => plugin.app.metadataCache.getFileCache(file)?.frontmatter || {};
export function chooseBook(plugin: SmartMediaNotesPlugin, action: (file: TFile) => void, file = plugin.app.workspace.getActiveFile()): void {
  if (file && meta(plugin, file)['smn-document-id']) { action(file); return; }
  new BookPicker(plugin, action).open();
}
class BookPicker extends FuzzySuggestModal<TFile> {
  constructor(private plugin: SmartMediaNotesPlugin, private choose: (file: TFile) => void) { super(plugin.app); this.setPlaceholder('Choose an imported book'); }
  getItems(): TFile[] { return this.app.vault.getMarkdownFiles().filter(file => meta(this.plugin, file)['smn-role'] === 'index'); }
  getItemText(file: TFile): string { return String(meta(this.plugin, file)['smn-title'] || file.basename); }
  onChooseItem(file: TFile): void { this.choose(file); }
}

export async function collectBook(plugin: SmartMediaNotesPlugin, file: TFile): Promise<{ book: ExportBook; index: TFile; files: TFile[] }> {
  const id: unknown = meta(plugin, file)['smn-document-id'];
  if (typeof id !== 'string' || !id) throw new Error('Choose an imported book.');
  const catalog = bookCatalog(plugin), index = catalog.indexFor(file);
  if (!index) throw new Error('The book contents note is missing. Restore it before exporting.');
  const files = catalog.filesFor(index);
  const order = new Map<string, number>();
  for (const link of plugin.app.metadataCache.getFileCache(index)?.links || []) {
    const dest = plugin.app.metadataCache.getFirstLinkpathDest(link.link, index.path);
    if (dest && !order.has(dest.path)) order.set(dest.path, order.size);
  }
  const chapters: ExportChapter[] = [];
  const text = async (note: TFile) => {
    const editor = plugin.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
      .find(view => view instanceof MarkdownView && view.file?.path === note.path && view.getMode() === 'source') as MarkdownView | undefined;
    return editor?.editor.getValue() ?? await plugin.app.vault.read(note);
  };
  const bodies = files.filter(candidate => meta(plugin, candidate)['smn-role'] === 'body').sort((a, b) =>
    (order.get(a.path) ?? (Number(meta(plugin, a)['smn-order']) || 100000)) - (order.get(b.path) ?? (Number(meta(plugin, b)['smn-order']) || 100000))
      || a.path.localeCompare(b.path, undefined, { numeric: true }));
  for (const chapter of bodies) {
    chapters.push({ path: chapter.path, title: String(meta(plugin, chapter)['smn-chapter'] || chapter.basename), markdown: await text(chapter) });
  }
  const notes = onlyAnnotations(await text(index));
  if (notes) chapters.push({ path: index.path, title: 'Book annotations', markdown: notes, annotationOnly: true });
  const fields = meta(plugin, index);
  return { index, files, book: { id, title: String(fields['smn-title'] || index.basename), author: String(meta(plugin, bodies[0] || index).author || ''), language: String(fields['smn-language'] || ''), chapters } };
}

export class BookExportModal extends Modal {
  private controller = new AbortController();
  constructor(private plugin: SmartMediaNotesPlugin, private file: TFile) { super(plugin.app); }
  onClose(): void { this.controller.abort(); this.contentEl.empty(); }
  onOpen(): void {
    if (!Platform.isDesktopApp) { new Notice('Book export is available on desktop.'); this.close(); return; }
    this.contentEl.addClass('smn-dialog');
    this.setTitle('Export book');
    let annotations = true, format = 'epub', folder = this.plugin.settings.bookExportFolder || 'Exports/Books';
    let location = 'vault', externalPath = '';
    let externalFileInput: TextComponent | undefined;
    let generation = 0;
    const invalidate = () => { generation++; resultActions?.empty(); };
    this.contentEl.createEl('p', { text: 'Export the current Markdown, including your edits. The original EPUB/MOBI is not required. Existing files are never replaced.' });
    new Setting(this.contentEl).setName('Format').addDropdown(dropdown => dropdown.addOptions({ epub: 'EPUB', zip: 'Markdown + resources (ZIP)' }).onChange(value => { format = value; invalidate(); }));
    new Setting(this.contentEl).setName('Include reading notes').setDesc('Includes notes in chapters and on the contents page, even when collapsed or hidden in reading mode. When off, marked note regions, legacy smn-note callouts and their recordings are removed.').addToggle(toggle => toggle.setValue(annotations).onChange(value => { annotations = value; invalidate(); }));
    if (Platform.isDesktopApp) new Setting(this.contentEl).setName('Save to').addDropdown(dropdown => dropdown
      .addOptions({ vault: 'Vault folder', external: 'Outside vault…' }).onChange(value => {
        location = value; vaultFolder.settingEl.toggle(value === 'vault'); externalFile.settingEl.toggle(value === 'external'); invalidate();
      }));
    const vaultFolder = new Setting(this.contentEl).setName('Export folder').addText(text => text.setValue(folder).onChange(value => { folder = value; invalidate(); }));
    const externalFile = new Setting(this.contentEl).setName('Destination file').setDesc('Choose a location, or enter a full file path. Leave blank to choose when exporting.')
      .addText(text => {
        text.setPlaceholder('Full destination file path').onChange(value => { externalPath = value.trim(); invalidate(); });
        if (Platform.isDesktopApp) externalFileInput = text;
      }).addButton(button => button.setButtonText('Browse…').onClick(async () => {
        try {
          const extension = format, revision = generation;
          const path = await chooseExportPath(`${safeName(String(meta(this.plugin, this.file)['smn-title'] || this.file.basename))}.${extension}`, extension);
          if (path && revision === generation && !this.controller.signal.aborted) { externalPath = path; externalFileInput?.setValue(path); invalidate(); }
        } catch (error) { new Notice(String(error)); }
      }));
    externalFile.settingEl.hide();
    this.contentEl.createEl('p', { text: 'EPUB includes text, tables, local images, book links and voice recordings; audio support varies by reader and format. ZIP exports voice recordings as ordinary audio attachments. Other plugin blocks, inline SVG and LaTeX are not converted to interactive or typeset content.' });
    const status = this.contentEl.createDiv({ attr: { role: 'status', 'aria-live': 'polite' } });
    const controls = this.contentEl.createDiv();
    const resultActions = this.contentEl.createDiv();
    new Setting(controls).addButton(button => button.setButtonText('Export').setCta().onClick(async () => {
      const outputFormat = format, includeNotes = annotations, revision = ++generation, outputLocation = location, outputPath = externalPath;
      resultActions.empty();
      button.setDisabled(true); status.setText('Preparing book…');
      try {
        const destination = outputLocation === 'vault' ? vaultPath(folder) : '';
        const { book, files } = await collectBook(this.plugin, this.file);
        const check = () => { if (this.controller.signal.aborted) throw new Error('Export cancelled.'); if (revision !== generation) throw new Error('Options changed. Export again.'); };
        const assetFile = (href: string, source: string): TFile | undefined => {
          const relative = resolveEntry(source, href);
          const exact = relative && this.app.vault.getAbstractFileByPath(relative);
          return exact instanceof TFile ? exact : this.app.metadataCache.getFirstLinkpathDest(href.split('#')[0], source) || undefined;
        };
        const assetCache = new Map<string, Uint8Array>();
        let bytes: Uint8Array, warnings: string[] = [];
        if (outputFormat === 'epub') {
          const output = await buildBookEpub(book, includeNotes, async (href, source) => {
            if (parseVoiceReference(href)) return this.plugin.voiceLibrary.asset(href);
            check(); const asset = assetFile(href, source);
            if (!asset) return undefined;
            if (asset.stat.size > 32 * 1024 * 1024) throw new Error(`Image exceeds 32 MiB: ${asset.path}`);
            let bytes = assetCache.get(asset.path);
            if (!bytes) { bytes = new Uint8Array(await this.app.vault.readBinary(asset)); assetCache.set(asset.path, bytes); }
            return { path: asset.path, bytes };
          }, this.controller.signal);
          bytes = output.bytes; warnings = output.warnings;
        } else {
          const chapterText = new Map(book.chapters.map(chapter => [chapter.path, chapter.markdown]));
          const resources = new Map<string, TFile>();
          const voiceAssets = new Map<string, { path: string; bytes: Uint8Array }>();
          const archive: Array<{ path: string; data: string | Uint8Array }> = [];
          for (const note of files) {
            const raw = chapterText.get(note.path) ?? await this.app.vault.read(note);
            let text = includeNotes ? raw : withoutAnnotations(raw);
            text = await portableVoiceMarkdown(text, async reference => {
              if (parseVoiceReference(reference)) return this.plugin.voiceLibrary.asset(reference);
              const asset = assetFile(reference, note.path);
              if (!asset) return undefined;
              if (asset.stat.size > 32 * 1024 * 1024) throw new Error(`Recording exceeds 32 MiB: ${asset.path}`);
              return { path: asset.path, bytes: new Uint8Array(await this.app.vault.readBinary(asset)) };
            }, voiceAssets, warnings, check);
            archive.push({ path: note.path, data: text });
            for (const href of markdownResourceLinks(text)) {
              if ([...voiceAssets.values()].some(asset => asset.path === href)) continue;
              const asset = assetFile(href, note.path);
              if (asset && asset.extension !== 'md') resources.set(asset.path, asset);
              else warnings.push(`Resource missing from Markdown archive: ${href}`);
            }
          }
          let size = archive.reduce((sum, item) => sum + (item.data as string).length * 2, 0);
          for (const asset of voiceAssets.values()) { size += asset.bytes.byteLength; archive.push({ path: asset.path, data: asset.bytes }); }
          if (size > 128 * 1024 * 1024) throw new Error('Archive text exceeds 128 MiB.');
          for (const resource of resources.values()) {
            check(); size += resource.stat.size;
            if (size > 128 * 1024 * 1024) throw new Error('Archive exceeds 128 MiB. Export a smaller selection of resources.');
            archive.push({ path: resource.path, data: new Uint8Array(await this.app.vault.readBinary(resource)) });
          }
          bytes = markdownArchive(archive, includeNotes);
        }
        check();
        status.empty();
        warnings.forEach(warning => status.createEl('p', { text: warning, cls: 'mod-warning' }));
        const save = async () => {
          check();
          if (outputLocation === 'external') {
            const name = `${safeName(book.title)}${includeNotes ? ' - annotated' : ''}.${outputFormat}`;
            const path = outputPath || await chooseExportPath(name, outputFormat);
            check();
            if (!path) { status.createEl('p', { text: 'Save cancelled. No file was written.' }); return; }
            const saved = await writeExternalExport(path, bytes, outputFormat, check);
            new Notice(`Book exported: ${saved}`); this.close(); return;
          }
          const parts = destination.split('/');
          for (let i = 1; i <= parts.length; i++) {
            const path = parts.slice(0, i).join('/');
            if (!await this.app.vault.adapter.exists(path)) await this.app.vault.createFolder(path);
          }
          const stem = `${destination}/${safeName(book.title)}${includeNotes ? ' - annotated' : ''}`;
          let path = `${stem}.${outputFormat}`, count = 2;
          while (await this.app.vault.adapter.exists(path)) path = `${stem} (${count++}).${outputFormat}`;
          check(); await this.app.vault.createBinary(path, new Uint8Array(bytes).buffer);
          new Notice(`Book exported: ${path}`); this.close();
        };
        if (warnings.length) {
          status.createEl('p', { text: 'Review these conversion warnings before saving. Markdown ZIP preserves the original editable syntax.' });
          const proceed = resultActions.createEl('button', { text: `Save ${outputFormat === 'epub' ? 'EPUB' : 'ZIP'} with these warnings` });
          proceed.addEventListener('click', () => { proceed.disabled = true; void save().catch(error => { status.createEl('p', { text: String(error) }); proceed.disabled = false; }); });
        } else await save();
      } catch (error) { status.setText(String(error)); }
      finally { button.setDisabled(false); }
    }));
  }
}

/** Only importer-owned copies inside this book can be offered for removal. */
export function retainedBookSource(indexPath: string, sourcePath: string): boolean {
  if (indexPath.lastIndexOf('/') < 1) return false;
  const root = indexPath.slice(0, indexPath.lastIndexOf('/'));
  return Boolean(root && /\.(epub|mobi)$/i.test(sourcePath) && (sourcePath.startsWith(root + '/_source/') || sourcePath.startsWith(root + '/_resources/source/'))
    && !sourcePath.split('/').some(part => part === '..' || part === '.'));
}

export class BookSourceCleanupModal extends Modal {
  constructor(private plugin: SmartMediaNotesPlugin, private file: TFile) { super(plugin.app); }
  onOpen(): void {
    this.contentEl.addClass('smn-dialog');
    this.setTitle('Remove retained book original');
    void this.render().catch(error => this.contentEl.createEl('p', { text: String(error) }));
  }
  onClose(): void { this.contentEl.empty(); }
  private async render(): Promise<void> {
    const { index, files } = await collectBook(this.plugin, this.file);
    const source: unknown = meta(this.plugin, index)['smn-source'];
    const original = typeof source === 'string' && retainedBookSource(index.path, source) && this.app.vault.getAbstractFileByPath(source);
    if (!(original instanceof TFile)) { this.contentEl.createEl('p', { text: 'This book has no retained importer copy. Existing vault originals are left at their original location.' }); return; }
    const mtime = original.stat.mtime, size = original.stat.size;
    this.contentEl.createEl('p', { text: `${original.path} · ${(original.stat.size / 1024 / 1024).toFixed(2)} MiB` });
    this.contentEl.createEl('p', { text: 'Markdown, images and annotations remain available, including EPUB export. Removing this copy loses the original publisher layout and any content that was not imported. The file will be moved to Obsidian trash.' });
    new Setting(this.contentEl).addButton(button => button.setButtonText('Move retained original to trash').setWarning().onClick(async () => {
      button.setDisabled(true);
      try {
        if (original.path !== source || original.stat.mtime !== mtime || original.stat.size !== size || meta(this.plugin, index)['smn-source'] !== source) throw new Error('Source changed or moved. Reopen this dialog.');
        await this.app.fileManager.trashFile(original);
        for (const note of files) await this.app.fileManager.processFrontMatter(note, fields => { if (fields['smn-source'] === source) fields['smn-source'] = ''; });
        new Notice('Retained original moved to trash. Markdown and annotations were preserved.'); this.close();
      } catch (error) { this.contentEl.createEl('p', { text: String(error) }); button.setDisabled(false); }
    }));
  }
}
