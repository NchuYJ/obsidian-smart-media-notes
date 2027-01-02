import type { TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';

export const bookRoot = (file: TFile): string => file.path.slice(0, Math.max(0, file.path.lastIndexOf('/')));
const inside = (file: TFile, root: string): boolean => !root || file.path.startsWith(root + '/');

/** A source document ID can be shared by independent imports or copied books. */
export function bookCatalog(plugin: SmartMediaNotesPlugin) {
  const files = plugin.app.vault.getMarkdownFiles();
  const fields = new Map(files.map(file => [file, plugin.app.metadataCache.getFileCache(file)?.frontmatter || {}]));
  const indexes = new Map<string, TFile[]>();
  for (const file of files) {
    const data = fields.get(file)!, id = data['smn-document-id'];
    if (data['smn-role'] !== 'index' || typeof id !== 'string' || !id) continue;
    if (!indexes.has(id)) indexes.set(id, []);
    indexes.get(id)!.push(file);
  }
  const indexFor = (file: TFile): TFile | undefined => {
    const id = fields.get(file)?.['smn-document-id'];
    if (typeof id !== 'string' || !id) return;
    const candidates = indexes.get(id) || [];
    const ancestors = candidates.filter(index => inside(file, bookRoot(index)));
    const nearest = ancestors.length ? Math.max(...ancestors.map(index => bookRoot(index).length)) : -1;
    const matches = ancestors.length ? ancestors.filter(index => bookRoot(index).length === nearest) : candidates;
    if (matches.length !== 1) throw new Error('Restore this book’s unique contents note before saving attachments or exporting. Keep each imported copy in its own folder.');
    return matches[0];
  };
  const filesFor = (index: TFile): TFile[] => {
    const id = fields.get(index)?.['smn-document-id'];
    return files.filter(file => {
      if (fields.get(file)?.['smn-document-id'] !== id) return false;
      try { return indexFor(file) === index; } catch { return false; }
    });
  };
  return { files, fields, indexFor, filesFor };
}
