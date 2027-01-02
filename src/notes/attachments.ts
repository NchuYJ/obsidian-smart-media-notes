import { Editor, MarkdownView, Notice, Setting, TFile, TFolder } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { refreshBookReading } from '../documents/reading';
import { DEFAULT_NOTE_ATTACHMENTS, noteAttachmentFolder } from '../storage/paths';
import { noteAttachmentRoot } from './context';
import { annotationAppearance } from '../documents/annotationAppearance';

export { DEFAULT_NOTE_ATTACHMENTS, noteAttachmentFolder } from '../storage/paths';
const image = /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico|heic)$/i;
const audio = /\.(webm|ogg|mp3|wav|m4a|aac|flac)$/i;
export function attachmentDestination(root: string, filename: string): string {
  root = noteAttachmentFolder(root);
  const name = filename.split(/[\\/]/).pop()!.replace(/[<>:"|?*\[\]#^\x00-\x1f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(-120) || 'attachment';
  const kind = image.test(name) ? 'images' : audio.test(name) ? 'audio' : 'files';
  return `${root}/${kind}/${crypto.randomUUID()}-${name}`;
}
async function ensureFolder(plugin: SmartMediaNotesPlugin, folder: string): Promise<void> {
  let current = '';
  for (const part of folder.split('/')) {
    current = current ? current + '/' + part : part;
    const entry = plugin.app.vault.getAbstractFileByPath(current);
    if (entry instanceof TFolder) continue;
    if (entry) throw new Error(`A file occupies the folder: ${current}`);
    try { await plugin.app.vault.createFolder(current); }
    catch (error) { if (!(plugin.app.vault.getAbstractFileByPath(current) instanceof TFolder)) throw error; }
  }
}
export async function saveNoteAttachment(plugin: SmartMediaNotesPlugin, name: string, bytes: ArrayBuffer, root = plugin.settings.noteAttachmentsFolder || DEFAULT_NOTE_ATTACHMENTS): Promise<TFile> {
  const path = attachmentDestination(root, name);
  await ensureFolder(plugin, path.slice(0, path.lastIndexOf('/')));
  return plugin.app.vault.createBinary(path, bytes);
}
function embed(plugin: SmartMediaNotesPlugin, file: TFile, source: string): string {
  return '!' + plugin.app.fileManager.generateMarkdownLink(file, source);
}
export async function insertNoteAttachments(plugin: SmartMediaNotesPlugin, editor: Editor, note: TFile, files: File[]): Promise<void> {
  if (!files.length) return;
  if (files.reduce((sum, file) => sum + file.size, 0) > 128 * 1024 * 1024) throw new Error('Insert at most 128 MiB at a time.');
  const snapshot = editor.getValue(), from = editor.getCursor('from'), to = editor.getCursor('to');
  const root = noteAttachmentRoot(plugin, note, snapshot, from.line);
  const created: TFile[] = [];
  try {
    for (const file of files) created.push(await saveNoteAttachment(plugin, file.name, await file.arrayBuffer(), root));
    const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.file !== note || view.editor !== editor || editor.getValue() !== snapshot) throw new Error('The note changed during attachment import. Retry in the intended note.');
    editor.replaceRange(created.map(file => embed(plugin, file, note.path)).join('\n') + '\n', from, to);
  } catch (error) {
    // These UUID paths were created by this operation and have never been inserted.
    for (const file of created) { try { await plugin.app.fileManager.trashFile(file); } catch { /* Retain on trash failure. */ } }
    throw error;
  }
}

/** Copies only this note's linked files, leaving shared originals untouched. */
export async function collectNoteAttachments(plugin: SmartMediaNotesPlugin, editor: Editor, note: TFile): Promise<number> {
  const { vault, metadataCache } = plugin.app, snapshot = editor.getValue();
  if (await vault.cachedRead(note) !== snapshot) throw new Error('Wait for the note to save before collecting attachments.');
  const cache = metadataCache.getFileCache(note);
  const candidates: Array<{ start: number; end: number; original: string; file: TFile; embedded: boolean; root: string; key: string }> = [];
  for (const link of [...cache?.embeds || [], ...cache?.links || []]) {
    const start = link.position.start.offset, end = link.position.end.offset;
    if (snapshot.slice(start, end) !== link.original) throw new Error('The link cache is updating. Retry shortly.');
    // Keep fragments, block embeds and plugin configuration databases in their native locations.
    if (link.link.includes('#') || /^(?:https?:|data:|smn-db:)/i.test(link.link)) continue;
    const file = metadataCache.getFirstLinkpathDest(link.link, note.path);
    const line = snapshot.slice(0, start).split('\n').length - 1;
    const root = noteAttachmentRoot(plugin, note, snapshot, line);
    if (!(file instanceof TFile) || /^(md|canvas|base|db|json)$/i.test(file.extension) || file.path.toLocaleLowerCase().startsWith(root.toLocaleLowerCase() + '/')) continue;
    candidates.push({ start, end, original: link.original, file, root, key: `${root}\n${file.path}`, embedded: link.original.startsWith('!') });
  }
  const unique = [...new Map(candidates.map(item => [item.key, item])).values()];
  if (unique.reduce((size, item) => size + item.file.stat.size, 0) > 128 * 1024 * 1024) throw new Error('Attachments exceed 128 MiB. Collect a smaller note.');
  const copies = new Map<string, TFile>();
  try {
    for (const item of unique) copies.set(item.key, await saveNoteAttachment(plugin, item.file.name, await vault.readBinary(item.file), item.root));
    const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.file !== note || view.editor !== editor || editor.getValue() !== snapshot) throw new Error('The note changed. Attachment links were left intact.');
    // One native edit preserves undo and avoids a partially rewritten note.
    let updated = snapshot;
    for (const item of candidates.sort((a, b) => b.start - a.start)) {
      const wiki = item.original.startsWith('!') ? item.original.slice(1) : item.original;
      const alias = /^\[\[[\s\S]*?\|([\s\S]*?)\]\]$/.exec(wiki)?.[1]
        ?? /^\[([^\]]*)\]\(/.exec(wiki)?.[1];
      const replacement = (item.embedded ? '!' : '') + plugin.app.fileManager.generateMarkdownLink(copies.get(item.key)!, note.path, undefined, alias);
      updated = updated.slice(0, item.start) + replacement + updated.slice(item.end);
    }
    if (updated !== snapshot) editor.replaceRange(updated, { line: 0, ch: 0 }, editor.offsetToPos(snapshot.length));
    return copies.size;
  } catch (error) {
    for (const file of copies.values()) { try { await plugin.app.fileManager.trashFile(file); } catch { /* Retain on trash failure. */ } }
    throw error;
  }
}

export function registerNoteAttachments(plugin: SmartMediaNotesPlugin): void {
  let importing = false;
  const insert = async (editor: Editor, note: TFile, files: File[]) => {
    if (importing) { new Notice('An attachment import is already running.'); return; }
    importing = true;
    try { await insertNoteAttachments(plugin, editor, note, files); }
    catch (error) { new Notice(String(error)); }
    finally { importing = false; }
  };
  plugin.registerEvent(plugin.app.workspace.on('editor-paste', (event, editor, info) => {
    if (event.defaultPrevented || plugin.settings.manageNoteAttachments === false || !info.file) return;
    const files = Array.from(event.clipboardData?.files || []);
    if (!files.length) return;
    event.preventDefault(); void insert(editor, info.file, files);
  }));
  plugin.registerEvent(plugin.app.workspace.on('editor-drop', (event, editor, info) => {
    if (event.defaultPrevented || plugin.settings.manageNoteAttachments === false || !info.file) return;
    // Vault explorer drags carry Obsidian data; let Obsidian preserve their existing links.
    if (Array.from(event.dataTransfer?.types || []).some(type => type.startsWith('obsidian'))) return;
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) return;
    event.preventDefault();
    void insert(editor, info.file, files);
  }));
  plugin.addCommand({ id: 'insert-note-attachments', name: 'Insert files into this Markdown note', icon: 'paperclip', editorCallback: (editor, info) => {
    if (!info.file) return;
    const note = info.file, picker = document.createElement('input'); picker.type = 'file'; picker.multiple = true;
    picker.addEventListener('change', () => { void insert(editor, note, Array.from(picker.files || [])); }, { once: true }); picker.click();
  } });
  plugin.addCommand({ id: 'collect-note-attachments', name: 'Copy this note’s linked attachments into the managed folder', icon: 'folder-input', editorCallback: async (editor, info) => {
    if (!info.file) return;
    try { new Notice(`Collected ${await collectNoteAttachments(plugin, editor, info.file)} attachment(s). Shared originals retained.`); }
    catch (error) { new Notice(String(error)); }
  } });
}

export function displayNoteSettings(host: HTMLElement, plugin: SmartMediaNotesPlugin): void {
  new Setting(host).setName('Markdown reading notes').setHeading();
  new Setting(host).setName('Show note regions in reading mode').setDesc('Editing always shows all Markdown.')
    .addToggle(toggle => toggle.setValue(plugin.settings.bookShowAnnotations !== false).onChange(async value => { plugin.settings.bookShowAnnotations = value; refreshBookReading(plugin); await plugin.saveSettings(); }));
  new Setting(host).setName('Highlight annotated passages').setDesc('Keep navigation links even when highlights are off.')
    .addToggle(toggle => toggle.setValue(plugin.settings.annotationHighlightSource !== false).onChange(async value => { plugin.settings.annotationHighlightSource = value; refreshBookReading(plugin); await plugin.saveSettings(); }));
  new Setting(host).setName('Collapsed annotation style').setDesc('Horizontal line keeps the title and tags visible.')
    .addDropdown(dropdown => dropdown.addOptions({ block: 'Block', line: 'Horizontal line' }).setValue(plugin.settings.annotationCollapsedStyle === 'line' ? 'line' : 'block').onChange(async value => {
      plugin.settings.annotationCollapsedStyle = value === 'line' ? 'line' : 'block'; refreshBookReading(plugin); await plugin.saveSettings();
    }));
  const appearance = annotationAppearance(plugin.settings);
  const sizes = [
    ['annotationFontSize', 'Annotation font size', 'Pixels, 10–32; 0 follows the note font. Applies only to annotations.', 0, 32, 1],
    ['annotationLineHeight', 'Annotation line height', 'Line-height multiplier, 1–2.5. Default: 1.5.', 1, 2.5, 0.1],
    ['annotationParagraphSpacing', 'Annotation paragraph spacing', 'Space between paragraphs in em, 0–2. Default: 0.35. Does not change Markdown text.', 0, 2, 0.05],
  ] as const;
  for (const [key, name, description, min, max, step] of sizes) {
    new Setting(host).setName(name).setDesc(description).addText(input => {
      input.inputEl.type = 'number'; input.inputEl.min = String(min); input.inputEl.max = String(max); input.inputEl.step = String(step);
      input.setValue(String(appearance[key])).onChange(async value => {
        const number = value.trim() ? Number(value) : annotationAppearance({})[key];
        const valid = Number.isFinite(number) && number >= min && number <= max && (key !== 'annotationFontSize' || number === 0 || number >= 10);
        input.inputEl.setCustomValidity(valid ? '' : description);
        if (!valid) return;
        plugin.settings[key] = number; refreshBookReading(plugin); await plugin.saveSettings();
      });
    });
  }
  new Setting(host).setName('Annotation background color').setDesc('#RGB or #RRGGBB. Leave blank for theme defaults.')
    .addText(input => input.setPlaceholder('#f4f0e6').setValue(appearance.annotationBackground).onChange(async value => {
      value = value.trim();
      const valid = !value || /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(value);
      input.inputEl.setCustomValidity(valid ? '' : 'Use a hex color such as #f4f0e6, or leave blank.');
      if (!valid) return;
      plugin.settings.annotationBackground = value; refreshBookReading(plugin); await plugin.saveSettings();
    }));
  new Setting(host).setName('Manage pasted and dropped attachments').setDesc('Apply the managed folder to all Markdown notes.')
    .addToggle(toggle => toggle.setValue(plugin.settings.manageNoteAttachments !== false).onChange(async value => { plugin.settings.manageNoteAttachments = value; await plugin.saveSettings(); }));
}
