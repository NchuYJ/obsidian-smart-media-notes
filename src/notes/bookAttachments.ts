import { Editor, MarkdownView, Notice, TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { annotationRanges, NOTE_START } from '../documents/annotations';
import { parseVoiceReference } from '../voice/database';
import { voiceBlocks } from '../voice/markdown';
import { bookAnnotationRoot } from './context';
import { saveNoteAttachment } from './attachments';

/** Route only complete annotation regions. Copies preserve shared source files and DB IDs. */
export async function routeBookAnnotationAttachments(plugin: SmartMediaNotesPlugin, note: TFile, editor?: Editor): Promise<number> {
  if (plugin.settings.bookAnnotationAttachments === false) return 0;
  const { vault, metadataCache, workspace } = plugin.app;
  const snapshot = editor?.getValue() ?? await vault.cachedRead(note), ranges = annotationRanges(snapshot);
  if (!ranges.length) return 0;
  const root = bookAnnotationRoot(plugin, note); if (!root) return 0;
  const inside = (offset: number) => {
    const line = snapshot.slice(0, offset).split('\n').length - 1;
    return ranges.some(range => line > range.start && line < range.end);
  };
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const created = new Map<string, TFile>();
  const scopedVoices = new Map<string, string>();
  let size = 0;
  const copy = async (file: TFile): Promise<TFile> => {
    const previous = created.get(file.path); if (previous) return previous;
    size += file.stat.size;
    if (size > 128 * 1024 * 1024) throw new Error('Annotation attachments exceed 128 MiB. Organize a smaller selection.');
    const result = await saveNoteAttachment(plugin, file.name, await vault.readBinary(file), root);
    created.set(file.path, result); return result;
  };
  try {
    const cache = metadataCache.getFileCache(note);
    for (const link of [...cache?.embeds || [], ...cache?.links || []]) {
      const start = link.position.start.offset, end = link.position.end.offset;
      if (snapshot.slice(start, end) !== link.original || !inside(start) || !inside(Math.max(start, end - 1))) continue;
      if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(link.link)) continue;
      const [path, ...fragment] = link.link.split('#');
      const file = metadataCache.getFirstLinkpathDest(path, note.path);
      if (!(file instanceof TFile) || /^(md|canvas|base|db|json)$/i.test(file.extension) || file.path.toLocaleLowerCase().startsWith(root.toLocaleLowerCase() + '/')) continue;
      const copied = await copy(file), embedded = link.original.startsWith('!'), raw = embedded ? link.original.slice(1) : link.original;
      const alias = /^\[\[[\s\S]*?\|([\s\S]*?)\]\]$/.exec(raw)?.[1] ?? /^\[([^\]]*)\]\(/.exec(raw)?.[1];
      edits.push({ start, end, text: (embedded ? '!' : '') + plugin.app.fileManager.generateMarkdownLink(copied, note.path, fragment.length ? '#' + fragment.join('#') : undefined, alias) });
    }
    for (const block of voiceBlocks(snapshot)) {
      if (!inside(block.start) || !inside(Math.max(block.start, block.end - 1))) continue;
      const ref = parseVoiceReference(block.reference); let replacement: string;
      if (ref) {
        const path = `${root}/voice/smn-voice.db`; if (ref.path === path) continue;
        replacement = scopedVoices.get(block.reference) || await plugin.voiceLibrary.copyReference(block.reference, path);
        scopedVoices.set(block.reference, replacement);
      } else {
        const file = vault.getAbstractFileByPath(block.reference);
        if (!(file instanceof TFile) || !/^(webm|ogg|wav|mp3|m4a|mp4|aac|flac)$/i.test(file.extension) || file.path.toLocaleLowerCase().startsWith(root.toLocaleLowerCase() + '/')) continue;
        replacement = (await copy(file)).path;
      }
      edits.push({ start: block.start, end: block.end, text: snapshot.slice(block.start, block.end).replace(block.reference, replacement) });
    }
    if (!edits.length) return 0;
    edits.sort((a, b) => b.start - a.start);
    for (let i = 1; i < edits.length; i++) if (edits[i].end > edits[i - 1].start) throw new Error('Overlapping attachment references. Wait for the note cache to update.');
    const apply = (text: string) => {
      if (text !== snapshot) throw new Error('The note changed while organizing annotation attachments. Original references were retained.');
      for (const edit of edits) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
      return text;
    };
    const views = workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
      .filter((view): view is MarkdownView => view instanceof MarkdownView && view.file === note && view.getMode() === 'source');
    if (views.some(view => view.editor.getValue() !== snapshot)) throw new Error('An open editor changed. Retry after saving the note.');
    const target = editor ?? views[0]?.editor;
    if (target) {
      if (editor && !views.some(view => view.editor === editor)) throw new Error('The editor switched to another note.');
      const text = apply(target.getValue());
      target.replaceRange(text, { line: 0, ch: 0 }, target.offsetToPos(snapshot.length));
    } else await vault.process(note, apply);
    return edits.length;
  } catch (error) {
    for (const file of created.values()) { try { await plugin.app.fileManager.trashFile(file); } catch { /* Keep recoverable copies on trash failure. */ } }
    // Copied DB rows are retained on failure; another note may already reference their IDs.
    throw error;
  }
}

export function registerBookAnnotationAttachments(plugin: SmartMediaNotesPlugin): void {
  const pending = new Map<TFile, ReturnType<typeof setTimeout>>(), attempted = new WeakMap<TFile, string>();
  let disposed = false;
  let queue: Promise<unknown> = Promise.resolve();
  const schedule = (file: TFile) => {
    if (disposed || plugin.settings.bookAnnotationAttachments === false) return;
    if (!plugin.app.metadataCache.getFileCache(file)?.frontmatter?.['smn-document-id']) return;
    const timer = pending.get(file); if (timer) clearTimeout(timer);
    pending.set(file, setTimeout(() => {
      pending.delete(file);
      queue = queue.then(async () => {
        if (disposed || plugin.app.vault.getAbstractFileByPath(file.path) !== file) return;
        const views = plugin.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
          .filter((view): view is MarkdownView => view instanceof MarkdownView && view.file === file && view.getMode() === 'source');
        const editor = views[0]?.editor, text = editor?.getValue() ?? await plugin.app.vault.cachedRead(file);
        if (!text.includes(NOTE_START) || attempted.get(file) === text) return;
        if (views.some(view => view.editor.getValue() !== text)) return;
        // Cache notifications may arrive after an editor event; retry a previously unchanged
        // snapshot on metadata changes so newly parsed links are not missed.
        attempted.set(file, text);
        await routeBookAnnotationAttachments(plugin, file, editor);
      }).catch(error => { if (!disposed) new Notice(`Book annotation attachments: ${String(error)}`); });
    }, 600));
  };
  plugin.registerEvent(plugin.app.metadataCache.on('changed', file => { attempted.delete(file); schedule(file); }));
  plugin.registerEvent(plugin.app.workspace.on('editor-change', (_editor, info) => { if (info.file) schedule(info.file); }));
  plugin.registerEvent(plugin.app.workspace.on('file-open', file => { if (file) schedule(file); }));
  plugin.app.workspace.onLayoutReady(() => { const file = plugin.app.workspace.getActiveFile(); if (file) schedule(file); });
  plugin.addCommand({ id: 'collect-book-annotation-attachments', name: 'Organize this note’s book annotation attachments', icon: 'folder-input', editorCallback: async (editor, info) => {
    if (!info.file) return;
    try { attempted.delete(info.file); new Notice(`Organized ${await routeBookAnnotationAttachments(plugin, info.file, editor)} annotation attachment reference(s). Shared originals retained.`); }
    catch (error) { new Notice(String(error)); }
  } });
  plugin.register(() => { disposed = true; pending.forEach(timer => clearTimeout(timer)); pending.clear(); });
}
