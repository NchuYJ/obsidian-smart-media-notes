import { MarkdownView, Modal, Notice, Setting, TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { collectBook } from './manage';
import { relativeLink } from './plan';
import { resolveEntry } from './epub';

export function compactBookPath(root: string, path: string, body: boolean): string {
  if (!path.startsWith(root + '/')) return path;
  const relative = path.slice(root.length + 1);
  if (relative.startsWith('_assets/')) return `${root}/_resources/assets/${relative.slice(8)}`;
  if (relative.startsWith('_source/')) return `${root}/_resources/source/${relative.slice(8)}`;
  if (body && !relative.startsWith('Chapters/')) return `${root}/Chapters/${relative.replace(/^(?:content|chapters)\//, '')}`;
  return path;
}

/** Also handles raw HTML image URLs that Obsidian's link updater may omit. */
export function remapBookLinks(markdown: string, oldPath: string, newPath: string, moves: Map<string, string>): string {
  const destinations = new Set(moves.values());
  const url = (value: string) => {
    if (/^(?:[a-z][\w+.-]*:|#|\/)/i.test(value)) return value;
    const current = resolveEntry(newPath, value);
    if (current && destinations.has(current)) return value; // Already updated by FileManager.
    const previous = resolveEntry(oldPath, value), moved = previous && moves.get(previous);
    if (!moved) return value;
    const suffix = value.match(/[?#].*$/)?.[0] || '';
    return relativeLink(newPath, moved) + suffix;
  };
  // Imported links are angle-delimited, so spaces in book titles stay unambiguous.
  let fence = '', count = 0;
  return markdown.split('\n').map(line => {
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) { fence = marker[1][0]; count = marker[1].length; }
      else if (marker[1][0] === fence && marker[1].length >= count && !marker[2].trim()) fence = '';
      return line;
    }
    if (fence) return line;
    return line.replace(/(\]\(<)([^>\n]+)(>\))/g, (_all, a: string, href: string, b: string) => a + url(href) + b)
      .replace(/(<(?:img|image)\b[^>]*?\s(?:src|href|xlink:href)=")([^"]+)(")/gi, (_all, a: string, href: string, b: string) => a + url(href) + b);
  }).join('\n');
}

export class BookOrganizeModal extends Modal {
  private closed = false;
  constructor(private plugin: SmartMediaNotesPlugin, private file: TFile) { super(plugin.app); }
  onOpen(): void {
    this.contentEl.addClass('smn-dialog');
    this.setTitle('Organize imported book folders');
    void this.preview().catch(error => this.contentEl.createEl('p', { text: String(error) }));
  }
  onClose(): void { this.closed = true; this.contentEl.empty(); }
  private async preview(): Promise<void> {
    const { index, files } = await collectBook(this.plugin, this.file);
    if (this.closed) return;
    const root = index.parent!.path;
    const bodies = new Set(files.filter(file => this.app.metadataCache.getFileCache(file)?.frontmatter?.['smn-role'] === 'body').map(file => file.path));
    const moves = new Map<string, string>();
    const candidates = this.app.vault.getFiles().filter(file => bodies.has(file.path) || file.path.startsWith(root + '/_assets/') || file.path.startsWith(root + '/_source/'));
    for (const file of candidates) {
      const to = compactBookPath(root, file.path, bodies.has(file.path));
      if (to !== file.path) moves.set(file.path, to);
    }
    if (!moves.size) { this.contentEl.createEl('p', { text: 'This book already uses the compact folder layout.' }); return; }
    const targets = new Set<string>();
    for (const to of moves.values()) {
      if (targets.has(to) || await this.app.vault.adapter.exists(to)) throw new Error(`Destination exists: ${to}. Nothing has been moved.`);
      targets.add(to);
    }
    if (this.closed) return;
    this.contentEl.createEl('p', { text: 'Move existing chapters and importer resources into Chapters/ and _resources/. Text, annotations, filenames and block IDs are preserved. Obsidian updates links in other notes according to Files and links → Automatically update internal links; enable that setting before proceeding.' });
    const list = this.contentEl.createEl('ul');
    moves.forEach((to, from) => list.createEl('li', { text: `${from} → ${to}` }));
    const status = this.contentEl.createEl('p', { attr: { role: 'status' } });
    new Setting(this.contentEl).addButton(button => button.setButtonText('Organize these files').setCta().onClick(async () => {
      button.setDisabled(true);
      const moved: Array<{ file: TFile; from: string; to: string }> = [];
      const originalPaths = new Map(files.map(file => [file, file.path]));
      const repaired = new Set<TFile>();
      const createdFolders: string[] = [];
      const guardEditor = (file: TFile, diskText: string) => {
        const dirty = this.app.workspace.getLeavesOfType('markdown').some(leaf => leaf.view instanceof MarkdownView && leaf.view.file === file && leaf.view.getMode() === 'source' && leaf.view.editor.getValue() !== diskText);
        if (dirty) throw new Error(`Unsaved edits in ${file.path}. Save them before organizing this book.`);
      };
      try {
        for (const note of files) guardEditor(note, await this.app.vault.read(note));
        for (const [from, to] of moves) {
          if (this.closed) throw new Error('Organization cancelled.');
          const file = this.app.vault.getAbstractFileByPath(from);
          if (!(file instanceof TFile) || await this.app.vault.adapter.exists(to)) throw new Error('Files changed after preview. Reopen this dialog.');
          const parts = to.split('/').slice(0, -1);
          for (let i = root.split('/').length + 1; i <= parts.length; i++) {
            const folder = parts.slice(0, i).join('/');
            if (!await this.app.vault.adapter.exists(folder)) { await this.app.vault.createFolder(folder); createdFolders.push(folder); }
          }
          await this.app.fileManager.renameFile(file, to); moved.push({ file, from, to });
          status.setText(`Moved ${moved.length}/${moves.size} files`);
        }
        if (this.closed) throw new Error('Organization cancelled.');
        for (const note of files) {
          if (this.closed) throw new Error('Organization cancelled.');
          await this.app.vault.process(note, text => { guardEditor(note, text); return remapBookLinks(text, originalPaths.get(note)!, note.path, moves); });
          repaired.add(note);
          await this.app.fileManager.processFrontMatter(note, fields => { if (typeof fields['smn-source'] === 'string' && moves.has(fields['smn-source'])) fields['smn-source'] = moves.get(fields['smn-source']); });
        }
        const oldFolders = [...new Set([...moves.keys()].flatMap(path => {
          const parts = path.split('/').slice(0, -1); return parts.map((_part, i) => parts.slice(0, i + 1).join('/')).filter(folder => folder.startsWith(root + '/'));
        }))].sort((a, b) => b.length - a.length);
        await this.removeEmpty(oldFolders);
        new Notice('Book folders organized. Annotations and block IDs were preserved.'); this.close();
      } catch (error) {
        const reverted = new Map<string, string>();
        for (const item of moved.reverse()) {
          try {
            if (item.file.path === item.to && !await this.app.vault.adapter.exists(item.from)) {
              await this.app.fileManager.renameFile(item.file, item.from); reverted.set(item.to, item.from);
            }
          } catch { /* Keep moved files intact if a concurrent operation prevents rollback. */ }
        }
        let repairFailed = false;
        for (const note of repaired) {
          try {
            const before = moves.get(originalPaths.get(note)!) || originalPaths.get(note)!;
            await this.app.vault.process(note, text => { guardEditor(note, text); return remapBookLinks(text, before, note.path, reverted); });
            await this.app.fileManager.processFrontMatter(note, fields => { if (reverted.has(fields['smn-source'])) fields['smn-source'] = reverted.get(fields['smn-source']); });
          } catch { repairFailed = true; }
        }
        await this.removeEmpty(createdFolders.reverse());
        const message = `${String(error)}${reverted.size < moved.length || repairFailed ? ' Some paths or links could not be restored; check the previewed destinations. No book files were deleted.' : ' Moves were rolled back.'}`;
        status.setText(message);
        if (this.closed) new Notice(message);
        button.setDisabled(false);
      }
    }));
  }
  private async removeEmpty(paths: string[]): Promise<void> {
    for (const path of paths) {
      try {
        const folder = this.app.vault.getAbstractFileByPath(path);
        const listing = await this.app.vault.adapter.list(path);
        if (folder && !listing.files.length && !listing.folders.length) await this.app.vault.delete(folder);
      } catch { /* Empty-folder cleanup is optional; preserve anything another editor added. */ }
    }
  }
}
