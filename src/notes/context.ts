import type { TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { annotationRanges } from '../documents/annotations';
import { DEFAULT_NOTE_ATTACHMENTS, generalVoiceDatabasePath, noteAttachmentFolder } from '../storage/paths';
import { bookCatalog, bookRoot } from '../documents/catalog';

export function importedBookRoot(plugin: SmartMediaNotesPlugin, file: TFile): string | undefined {
  const id = plugin.app.metadataCache.getFileCache(file)?.frontmatter?.['smn-document-id'];
  if (typeof id !== 'string' || !id) return;
  const index = bookCatalog(plugin).indexFor(file);
  if (!index) return;
  const root = bookRoot(index);
  return root ? noteAttachmentFolder(root) : '';
}

export function bookAnnotationRoot(plugin: SmartMediaNotesPlugin, file: TFile): string | undefined {
  if (plugin.settings.bookAnnotationAttachments === false) return;
  const root = importedBookRoot(plugin, file); if (root === undefined) return;
  const folder = noteAttachmentFolder(plugin.settings.bookAnnotationFolder || 'annotation');
  return root ? `${root}/${folder}` : folder;
}

export function noteAttachmentRoot(plugin: SmartMediaNotesPlugin, file: TFile, markdown: string, line: number): string {
  if (annotationRanges(markdown).some(range => line > range.start && line < range.end)) {
    const root = bookAnnotationRoot(plugin, file); if (root !== undefined) return root;
  }
  return noteAttachmentFolder(plugin.settings.noteAttachmentsFolder || DEFAULT_NOTE_ATTACHMENTS);
}

export function voiceDatabaseForNote(plugin: SmartMediaNotesPlugin, file: TFile, markdown: string, line: number): string {
  if (annotationRanges(markdown).some(range => line > range.start && line < range.end)) {
    const root = bookAnnotationRoot(plugin, file); if (root !== undefined) return `${root}/voice/smn-voice.db`;
  }
  return generalVoiceDatabasePath(plugin.settings);
}
