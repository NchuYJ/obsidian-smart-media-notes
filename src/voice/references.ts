import { MarkdownView, Notice, TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { parseVoiceReference, voiceReference } from './database';

// Count even references outside players: copied IDs and code samples may still be useful.
export function databaseReferences(text: string): Set<string> {
  const result = new Set<string>();
  for (const match of text.matchAll(/smn-db:[^\s#`<>]+#[a-f\d-]{36}/gi)) {
    const ref = parseVoiceReference(match[0]);
    if (ref) result.add(voiceReference(ref.path, ref.id));
  }
  return result;
}

export class VoiceReferenceIndex {
  readonly notes = new Map<string, Set<string>>();
  readonly removed = new Set<string>();
  readonly added = new Set<string>();
  update(path: string, text: string, baseline = false): void {
    const before = this.notes.get(path) || new Set<string>(), after = databaseReferences(text);
    if (!baseline) {
      for (const ref of before) if (!after.has(ref)) this.removed.add(ref);
      for (const ref of after) if (!before.has(ref)) this.added.add(ref);
    }
    this.notes.set(path, after);
  }
  rename(oldPath: string, path: string): void {
    const refs = this.notes.get(oldPath); this.notes.delete(oldPath);
    if (refs) this.notes.set(path, refs);
  }
  has(reference: string): boolean { return [...this.notes.values()].some(refs => refs.has(reference)); }
  async reconcile(remove: (ref: string) => Promise<void>, restore: (ref: string) => Promise<unknown>): Promise<void> {
    for (const ref of this.added) { if (this.has(ref)) await restore(ref); this.added.delete(ref); }
    for (const ref of this.removed) {
      if (!this.has(ref)) await remove(ref);
      // If an edit arrived during the database write, leave a restore for the next pass.
      if (this.has(ref)) this.added.add(ref);
      this.removed.delete(ref);
    }
  }
}

/** Legacy file deletion is conservative and always uses Obsidian trash. */
export async function trashUnsharedLegacyVoice(plugin: SmartMediaNotesPlugin, reference: string): Promise<boolean> {
  const { vault, workspace, metadataCache } = plugin.app;
  const file = vault.getAbstractFileByPath(reference);
  if (!(file instanceof TFile) || !/^(webm|ogg|wav|mp3|m4a|mp4|aac|flac)$/i.test(file.extension)) return false;
  const name = file.name.toLocaleLowerCase(), encoded = encodeURIComponent(file.name).toLocaleLowerCase();
  for (const note of vault.getFiles().filter(note => /^(md|canvas|base)$/i.test(note.extension))) {
    const views = workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
      .filter((view): view is MarkdownView => view instanceof MarkdownView && view.file === note && view.getMode() === 'source');
    const texts = views.length ? views.map(view => view.editor.getValue()) : [await vault.cachedRead(note)];
    if (texts.some(text => text.toLocaleLowerCase().includes(name) || text.toLocaleLowerCase().includes(encoded))) return false;
    // Obsidian supports extensionless links such as [[Audio/idea]].
    const cache = metadataCache.getFileCache(note);
    if ([...cache?.embeds || [], ...cache?.links || []].some(link => metadataCache.getFirstLinkpathDest(link.link.split('#')[0], note.path) === file)) return false;
  }
  await plugin.app.fileManager.trashFile(file); return true;
}

/** One batched baseline, then changed files only. Never delete from an incomplete inventory. */
export function registerVoiceReferences(plugin: SmartMediaNotesPlugin): void {
  const { vault, workspace } = plugin.app, index = new VoiceReferenceIndex();
  const failed = new Set<string>();
  const pendingEditors = new Map<TFile, ReturnType<typeof setTimeout>>();
  let ready = false, disposed = false, timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const liveText = (file: TFile): string | undefined => {
    const views = workspace.getLeavesOfType('markdown').map(leaf => leaf.view).filter((view): view is MarkdownView => view instanceof MarkdownView && view.file === file && view.getMode() === 'source');
    if (views.length > 1 && views.some(view => view.editor.getValue() !== views[0].editor.getValue())) throw new Error('Open editors disagree. Finish editing before voice cleanup.');
    return views[0]?.editor.getValue();
  };
  const reconcile = async () => {
    if (!ready || disposed || failed.size) return;
    for (const leaf of workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file && view.getMode() === 'source') index.update(view.file.path, liveText(view.file)!);
    }
    await index.reconcile(async reference => {
      if (plugin.settings.voiceDeleteWithMarkdown === false || disposed) return;
      const ref = parseVoiceReference(reference)!;
      await plugin.voiceLibrary.database(ref.path).delete(ref.id, true);
    }, async reference => {
      if (disposed) return;
      const ref = parseVoiceReference(reference)!;
      await plugin.voiceLibrary.database(ref.path).restore(ref.id);
    });
  };
  const schedule = () => {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { queue = queue.then(reconcile).catch(error => new Notice(`Voice cleanup deferred: ${String(error)}`)); }, 1500);
  };
  const read = (file: TFile, baseline = false) => {
    queue = queue.then(async () => {
      if (disposed || file.extension !== 'md') return;
      try {
        const text = liveText(file) ?? await vault.cachedRead(file);
        if (disposed || vault.getAbstractFileByPath(file.path) !== file) return;
        index.update(file.path, liveText(file) ?? text, baseline); failed.delete(file.path);
      } catch { failed.add(file.path); }
    }).then(schedule);
    return queue;
  };
  plugin.registerEvent(vault.on('modify', file => { if (file instanceof TFile) void read(file); }));
  plugin.registerEvent(vault.on('create', file => { if (file instanceof TFile) void read(file); }));
  plugin.registerEvent(vault.on('delete', file => {
    if (!(file instanceof TFile)) return;
    queue = queue.then(() => { index.update(file.path, ''); index.notes.delete(file.path); failed.delete(file.path); schedule(); });
  }));
  plugin.registerEvent(vault.on('rename', (file, oldPath) => {
    if (!(file instanceof TFile)) return;
    queue = queue.then(() => {
      index.rename(oldPath, file.path);
      if (failed.delete(oldPath)) failed.add(file.path);
    });
    void read(file);
  }));
  plugin.voiceLibrary.onReferenceRemoved = reference => {
    const ref = parseVoiceReference(reference);
    if (ref) index.removed.add(voiceReference(ref.path, ref.id));
    schedule();
  };
  plugin.registerEvent(workspace.on('editor-change', (_editor, info) => {
    const file = info.file; if (!file) return;
    const pending = pendingEditors.get(file); if (pending) clearTimeout(pending);
    pendingEditors.set(file, setTimeout(() => { pendingEditors.delete(file); void read(file); }, 400));
  }));
  workspace.onLayoutReady(() => {
    void (async () => {
      let count = 0;
      for (const file of vault.getMarkdownFiles()) {
        if (disposed) return; await read(file, true);
        if (++count % 40 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      ready = true;
      if (failed.size) new Notice(`Automatic voice cleanup paused: ${failed.size} note(s) could not be read. Reopen the plugin after resolving them.`);
      schedule();
    })();
  });
  plugin.register(() => {
    disposed = true; if (timer) clearTimeout(timer);
    pendingEditors.forEach(timer => clearTimeout(timer)); pendingEditors.clear();
    plugin.voiceLibrary.onReferenceRemoved = undefined; index.notes.clear();
  });
}
