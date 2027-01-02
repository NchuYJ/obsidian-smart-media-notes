import { Platform } from 'obsidian';

interface SaveDialog {
  showSaveDialog(options: { title: string; defaultPath: string; filters: { name: string; extensions: string[] }[] }): Promise<{ canceled: boolean; filePath?: string }>;
}

/** Electron is optional and never loaded on mobile. A full path is also accepted by the dialog UI. */
export async function chooseExportPath(name: string, extension: string): Promise<string | undefined> {
  if (!Platform.isDesktopApp) throw new Error('Export outside the vault is available on desktop.');
  // Obsidian exposes Electron remote on desktop; the import must stay out of mobile startup.
  let dialog: SaveDialog | undefined;
  try {
    const electron = require('electron') as { remote?: { dialog?: SaveDialog }; dialog?: SaveDialog };
    dialog = electron.remote?.dialog ?? electron.dialog;
  } catch { /* Try the standalone remote module supplied by newer desktop hosts. */ }
  if (!dialog) try { dialog = (require('@electron/remote') as { dialog?: SaveDialog }).dialog; } catch { /* Full-path input remains available. */ }
  if (!dialog) throw new Error('The system save dialog is unavailable. Enter a full destination file path instead.');
  const result = await dialog.showSaveDialog({ title: 'Export book', defaultPath: name,
    filters: [{ name: extension === 'epub' ? 'EPUB book' : 'Markdown archive', extensions: [extension] }] });
  return result.canceled ? undefined : result.filePath;
}

/** Exclusive creation protects existing exports, even if another process creates the path after selection. */
export async function writeExternalExport(path: string, bytes: Uint8Array, extension: string, check: () => void): Promise<string> {
  if (!Platform.isDesktopApp) throw new Error('Export outside the vault is available on desktop.');
  // Obsidian runs this CommonJS bundle in a renderer: import('node:…') tries to fetch a URL.
  const fs = require('node:fs/promises') as typeof import('node:fs/promises');
  const paths = require('node:path') as typeof import('node:path');
  if (!paths.isAbsolute(path) || /[\x00-\x1f]/.test(path)) throw new Error('Enter a full destination file path.');
  const destination = path.toLowerCase().endsWith('.' + extension) ? path : path + '.' + extension;
  check();
  const file = await fs.open(destination, 'wx').catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('That file already exists. Choose a new export filename.');
    throw error;
  });
  try {
    await file.writeFile(bytes);
    check();
  } catch (error) {
    await file.close();
    await fs.unlink(destination);
    throw error;
  }
  await file.close();
  return destination;
}
