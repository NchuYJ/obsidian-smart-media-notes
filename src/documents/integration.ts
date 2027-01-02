import { Platform, Setting, TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { openBookImport } from './dialog';
import { BookExportModal, BookSourceCleanupModal, chooseBook } from './manage';
import { BookOrganizeModal } from './organize';

export function registerBookImport(plugin: SmartMediaNotesPlugin): void {
  if (!Platform.isDesktopApp) return;
  plugin.addCommand({ id: 'import-book', name: 'Import book', icon: 'book-open', callback: () => openBookImport(plugin) });
  plugin.addCommand({ id: 'export-book', name: 'Export book as EPUB or Markdown archive', icon: 'book-up', callback: () => chooseBook(plugin, file => new BookExportModal(plugin, file).open()) });
  plugin.addCommand({ id: 'remove-book-source', name: 'Remove retained book original', icon: 'archive', callback: () => chooseBook(plugin, file => new BookSourceCleanupModal(plugin, file).open()) });
  plugin.addCommand({ id: 'organize-book-folders', name: 'Organize imported book folders', icon: 'folder-tree', callback: () => chooseBook(plugin, file => new BookOrganizeModal(plugin, file).open()) });
  plugin.registerEvent(plugin.app.workspace.on('file-menu', (menu, file) => {
    if (file instanceof TFile && /^epub$/i.test(file.extension) && Platform.isDesktopApp) {
      menu.addItem(item => item.setTitle('Import book as Markdown').setIcon('book-open').onClick(() => openBookImport(plugin, file)));
    }
    if (file instanceof TFile && plugin.app.metadataCache.getFileCache(file)?.frontmatter?.['smn-document-id']) {
      menu.addItem(item => item.setTitle('Export book').setIcon('book-up').onClick(() => new BookExportModal(plugin, file).open()));
      menu.addItem(item => item.setTitle('Remove retained book original').setIcon('archive').onClick(() => new BookSourceCleanupModal(plugin, file).open()));
      menu.addItem(item => item.setTitle('Organize book folders').setIcon('folder-tree').onClick(() => new BookOrganizeModal(plugin, file).open()));
    }
  }));
}

export function displayBookSettings(host: HTMLElement, plugin: SmartMediaNotesPlugin): void {
  if (!Platform.isDesktopApp) return;
  new Setting(host).setName('Books and documents').setHeading();
  new Setting(host).setName('EPUB import').setDesc('Import on desktop and read on any device.')
    .addButton(button => button.setButtonText('Import book').setDisabled(!Platform.isDesktopApp).onClick(() => openBookImport(plugin)));
  new Setting(host).setName('Keep original book by default').setDesc('Only external EPUBs are copied. Vault originals stay in place.')
    .addToggle(toggle => toggle.setValue(plugin.settings.bookKeepSource === true).onChange(async value => { plugin.settings.bookKeepSource = value; await plugin.saveSettings(); }));
  new Setting(host).setName('Reclaim retained original space').addButton(button => button.setButtonText('Choose book').onClick(() => chooseBook(plugin, file => new BookSourceCleanupModal(plugin, file).open())));
}
