import { FuzzySuggestModal, Modal, Notice, Platform, Setting, TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import type { BookDocument, BookPlan, ImportOptions } from './types';
import { safeName, vaultPath } from './types';
import { readBookEpub } from './epub';
import { planBook } from './plan';
import { uniqueBookFolder, writeBook } from './write';

export class BookImportModal extends Modal {
  private controller = new AbortController();
  private book?: BookDocument;
  private original?: { name: string; bytes: ArrayBuffer; file?: TFile };
  private options: ImportOptions;
  private plan?: BookPlan;
  private id = crypto.randomUUID();
  private status!: HTMLElement;
  private busy = false;
  private revision = 0;
  private keepSource: boolean;

  constructor(private plugin: SmartMediaNotesPlugin, private file?: TFile) {
    super(plugin.app);
    this.keepSource = plugin.settings.bookKeepSource === true;
    this.options = { folder: plugin.settings.bookImportFolder || 'Books', selected: new Set(), depth: 1, hierarchy: false };
  }

  onOpen(): void {
    if (!Platform.isDesktopApp) { new Notice('Book import is available on desktop.'); this.close(); return; }
    this.contentEl.addClass('smn-dialog');
    this.setTitle('Import book');
    this.modalEl.addClass('smn-book-import');
    this.render();
    if (this.file) void this.load(this.file).catch(error => this.report(error));
  }

  onClose(): void { this.controller.abort(); this.original = undefined; this.book = undefined; this.plan = undefined; this.contentEl.empty(); }
  private report(error: unknown): void {
    if (this.contentEl.isConnected) this.status.setText(error instanceof Error ? error.message : String(error));
  }

  private render(): void {
    const host = this.contentEl;
    host.empty();
    host.createEl('p', { text: 'Import an EPUB as editable Markdown. Files stay on this device.' });
    const actions = new Setting(host).setName('Source book');
    actions.addButton(button => button.setButtonText('Choose from vault').onClick(() => {
      if (!this.busy) new BookFileModal(this.plugin, file => { void this.load(file).catch(error => this.report(error)); }).open();
    }));
    actions.addButton(button => button.setButtonText('Choose from device').onClick(() => {
      if (this.busy) return;
      const input = host.createEl('input', { type: 'file', attr: { accept: '.epub', 'aria-label': 'Choose book' } });
      input.hidden = true;
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        input.remove();
        if (file) void this.load(file).catch(error => this.report(error));
      }, { once: true });
      input.click();
    }));
    this.status = host.createEl('p', { attr: { role: 'status', 'aria-live': 'polite' } });
    if (!this.book) return;
    const book = this.book;
    const invalidate = () => { this.revision++; this.plan = undefined; preview.empty(); confirm.disabled = true; };
    new Setting(host).setName('Title').addText(text => text.setValue(book.title).onChange(value => { book.title = value; invalidate(); }));
    new Setting(host).setName('Author').addText(text => text.setValue(book.author).onChange(value => { book.author = value; invalidate(); }));
    new Setting(host).setName('Language').setDesc('Language code such as en, de or zh.').addText(text => text.setValue(book.language).onChange(value => { book.language = value; invalidate(); }));
    new Setting(host).setName('Destination parent folder').addText(text => text.setValue(this.options.folder).onChange(value => { this.options.folder = value; invalidate(); }));
    new Setting(host).setName('Output').addDropdown(dropdown => dropdown.addOptions({ '0': 'One Markdown file', '1': 'Split at level 1', '2': 'Split at level 2', '3': 'Split at level 3', '4': 'Split at level 4', '5': 'Split at level 5', '6': 'Split at level 6' })
      .setValue(String(this.options.depth)).onChange(value => { this.options.depth = Number(value); invalidate(); }));
    new Setting(host).setName('Folders follow chapter hierarchy').addToggle(toggle => toggle.setValue(this.options.hierarchy).onChange(value => { this.options.hierarchy = value; invalidate(); }));
    new Setting(host).setName('Keep a copy of the original book').setDesc('Off saves disk and sync space. Markdown and images are sufficient for reading, lookup and export. An existing vault source is referenced without copying or deleting it.')
      .addToggle(toggle => toggle.setValue(this.keepSource).onChange(value => { this.keepSource = value; invalidate(); }));
    const pages = [...new Set(book.chapters.reduce<string[]>((all, ch) => all.concat(ch.startPage || [], ch.pages), []))];
    if (pages.length) new Setting(host).setName('Publisher page labels').setDesc(`Leave blank for all pages. Available: ${pages.join(', ').slice(0, 400)}`)
      .addText(text => text.setPlaceholder('12, 13, iv').onChange(value => {
        this.options.pages = value.trim() ? new Set(value.split(',').map(label => label.trim()).filter(Boolean)) : undefined;
        invalidate();
      }));
    const chapterControls = host.createDiv({ cls: 'smn-book-actions' });
    const chapterList = host.createDiv({ cls: 'smn-book-chapters' });
    const checkboxes: HTMLInputElement[] = [];
    for (const chapter of book.chapters) {
      const label = chapterList.createEl('label', { cls: 'smn-book-chapter' });
      label.setCssStyles({ paddingInlineStart: `${Math.min(chapter.level - 1, 6) * 16}px` });
      const check = label.createEl('input', { type: 'checkbox' });
      check.checked = this.options.selected.has(chapter.id);
      check.addEventListener('change', () => { if (check.checked) this.options.selected.add(chapter.id); else this.options.selected.delete(chapter.id); invalidate(); });
      label.createSpan({ text: chapter.title });
      checkboxes.push(check);
    }
    for (const [text, selected] of [['Select all', true], ['Clear selection', false]] as const) {
      chapterControls.createEl('button', { text }).addEventListener('click', () => {
        this.options.selected = new Set(selected ? book.chapters.map(ch => ch.id) : []);
        checkboxes.forEach(check => { check.checked = selected; }); invalidate();
      });
    }
    const buttons = host.createDiv({ cls: 'smn-book-actions' });
    const makePreview = buttons.createEl('button', { text: 'Preview import' });
    const confirm = buttons.createEl('button', { text: 'Confirm import', cls: 'mod-cta' });
    confirm.disabled = true;
    buttons.createEl('button', { text: 'Cancel', cls: 'smn-book-cancel' }).addEventListener('click', () => this.close());
    const preview = host.createDiv({ cls: 'smn-book-preview' });
    makePreview.addEventListener('click', () => { void (async () => {
      if (this.busy) return;
      this.busy = true;
      const revision = this.revision;
      confirm.disabled = true;
      try {
        if (!book.title.trim()) throw new Error('Enter a book title.');
        if (this.options.pages && [...this.options.pages].some(page => !pages.includes(page))) throw new Error('Use page labels listed above, separated by commas.');
        const folder = await uniqueBookFolder(this.app.vault, `${vaultPath(this.options.folder)}/${safeName(book.title)}`);
        if (this.controller.signal.aborted) return;
        if (revision !== this.revision) throw new Error('Options changed. Preview again.');
        const sourceName = safeName(this.original!.name.replace(/\.epub$/i, '')) + '.epub';
        const source = this.original!.file?.path || (this.keepSource ? `${folder}/_resources/source/${sourceName}` : '');
        this.plan = planBook(book, { ...this.options, folder }, this.id, source);
        if (!this.original!.file && this.keepSource) this.plan.files.push({ path: source, data: new Uint8Array(this.original!.bytes) });
        preview.empty();
        preview.createEl('h3', { text: `${this.plan.files.length} files · ${folder}` });
        const tree = preview.createEl('ul');
        this.plan.files.forEach(file => tree.createEl('li', { text: file.path }));
        for (const warning of this.plan.warnings) preview.createEl('p', { text: warning, cls: 'mod-warning' });
        for (const file of this.plan.files.filter(file => typeof file.data === 'string')) {
          const details = preview.createEl('details');
          details.createEl('summary', { text: file.path });
          details.createEl('pre', { text: String(file.data) });
        }
        confirm.disabled = false;
        this.status.setText('Review chapter selection, file paths and Markdown before confirming.');
      } catch (error) { this.plan = undefined; this.report(error); }
      finally { this.busy = false; }
    })(); });
    confirm.addEventListener('click', () => { void (async () => {
      if (!this.plan || this.busy) return;
      const plan = this.plan;
      const parentFolder = this.options.folder;
      this.busy = true;
      confirm.disabled = true;
      const controls = Array.from(host.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement>('input,button,select,textarea'));
      controls.forEach(control => { if (!control.classList.contains('smn-book-cancel')) control.disabled = true; });
      try {
        await writeBook(this.app.vault, plan, this.controller.signal, (written, total) => this.status.setText(`Writing ${written}/${total} files…`));
        this.plugin.settings.bookImportFolder = parentFolder;
        await this.plugin.saveSettings();
        const path = plan.indexPath;
        this.close();
        await this.app.workspace.openLinkText(path, '', true);
        new Notice('Book imported. Markdown can be read and searched on any synced device.');
      } catch (error) { this.report(error); }
      finally { this.busy = false; controls.forEach(control => { control.disabled = false; }); confirm.disabled = true; }
    })(); });
  }

  private async load(file: TFile | File): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.status.setText('Reading book…');
    try {
      const size = file instanceof TFile ? file.stat.size : file.size;
      if (size > 64 * 1024 * 1024) throw new Error('Book exceeds the 64 MiB import limit.');
      if (!/\.epub$/i.test(file.name)) throw new Error('Choose an EPUB file. Convert other book formats to EPUB before importing.');
      const bytes = file instanceof TFile ? await this.app.vault.readBinary(file) : await file.arrayBuffer();
      if (this.controller.signal.aborted) return;
      this.book = readBookEpub(bytes, file.name.replace(/\.[^.]+$/, ''));
      this.original = { name: file.name, bytes, ...(file instanceof TFile ? { file } : {}) };
      this.id = crypto.randomUUID();
      this.options.selected = new Set(this.book.chapters.map(ch => ch.id));
      this.options.pages = undefined;
      this.plan = undefined;
      this.render();
      this.status.setText(`${this.book.chapters.length} chapters found.`);
    } finally { this.busy = false; }
  }
}

class BookFileModal extends FuzzySuggestModal<TFile> {
  constructor(plugin: SmartMediaNotesPlugin, private choose: (file: TFile) => void) { super(plugin.app); this.setPlaceholder('Choose an EPUB'); }
  getItems(): TFile[] { return this.app.vault.getFiles().filter(file => /^epub$/i.test(file.extension)); }
  getItemText(file: TFile): string { return file.path; }
  onChooseItem(file: TFile): void { this.choose(file); }
}

export function openBookImport(plugin: SmartMediaNotesPlugin, file?: TFile): void {
  if (!Platform.isDesktopApp) { new Notice('Import books on desktop; read and search synced Markdown on mobile.'); return; }
  new BookImportModal(plugin, file).open();
}
