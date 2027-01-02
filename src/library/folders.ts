import { createLibraryGroup, createLibrarySection, openLibrarySettings, type LibraryContext } from './ui';

export function renderFolderSection(parent: HTMLElement, context: LibraryContext): void {
  const folders = context.plugin.settings.mediaFolders.filter((folder): folder is string => typeof folder === 'string' && !!folder.trim()).map(folder => folder.trim());
  const section = createLibrarySection(parent, 'Media Folders', folders.length, context.state);
  if (!folders.length) {
    const empty = section.createDiv({ cls: 'smn-library-section-hint', text: 'Add media folders in settings.' });
    empty.addEventListener('click', () => openLibrarySettings(context)); return;
  }
  const list = section.createDiv({ cls: 'smn-library-scroll-list' });
  for (const folder of folders) {
    const { body, status } = createLibraryGroup(list, { title: folder, key: `folder:${folder}` }, context.state);
    const files = context.plugin.getMediaFilesInFolder(folder); status.textContent = String(files.length);
    if (!files.length) body.createDiv({ cls: 'smn-library-message', text: 'No media files found.' });
    for (const file of files) {
      const row = body.createDiv({ cls: 'smn-folder-row' });
      row.createDiv({ cls: 'smn-folder-row-title', text: file.basename });
      row.createDiv({ cls: 'smn-library-item-meta', text: file.path });
      row.addEventListener('click', () => { void context.plugin.openLibraryMedia(file.playableUrl, file.vaultFile || null, { title: file.basename, sourceLabel: folder, displayPath: file.path }); });
    }
  }
}
