import { Notice, Setting } from 'obsidian';
import { openVoiceManager } from '../voice/manager';
import type SmartMediaNotesPlugin from '../main';
import { DEFAULT_NOTE_ATTACHMENTS, noteAttachmentFolder } from './paths';

type FolderKey = 'noteAttachmentsFolder' | 'recordingsFolder' | 'subtitleStorageFolder' | 'bookImportFolder' | 'bookExportFolder' | 'bookAnnotationFolder';

function folderSetting(host: HTMLElement, plugin: SmartMediaNotesPlugin, name: string, key: FolderKey, fallback: string, description: string): void {
  new Setting(host).setName(name).setDesc(description).addText(input => {
    input.setValue(plugin.settings[key] || fallback);
    input.inputEl.addEventListener('change', () => { void (async () => {
      const previous = plugin.settings[key];
      try {
        const path = noteAttachmentFolder(input.getValue());
        if (key === 'bookAnnotationFolder' && /^(?:Chapters|_resources|_assets|_source|content)(?:\/|$)/i.test(path)) throw new Error('Choose a separate folder for book annotations.');
        plugin.settings[key] = path; await plugin.saveSettings();
        input.setValue(path); input.inputEl.setCustomValidity('');
      } catch (error) { plugin.settings[key] = previous; input.inputEl.setCustomValidity(String(error)); input.inputEl.reportValidity(); }
    })(); });
  });
}

export function displayStorageSettings(host: HTMLElement, plugin: SmartMediaNotesPlugin): void {
  new Setting(host).setName('Folders').setHeading();
  const folder = (name: string, key: FolderKey, fallback: string, description: string) =>
    folderSetting(host, plugin, name, key, fallback, description);
  folder('Shared attachment folder', 'noteAttachmentsFolder', DEFAULT_NOTE_ATTACHMENTS, 'New files only. Existing files stay in place.');
  folder('Voice recording storage folder', 'recordingsFolder', DEFAULT_NOTE_ATTACHMENTS + '/voice', 'New recordings only. Existing databases stay in place.');
  folder('Subtitle storage folder', 'subtitleStorageFolder', DEFAULT_NOTE_ATTACHMENTS + '/subtitles', 'Subtitle files, index and direct URL map.');
  folder('Book folder', 'bookImportFolder', 'Books', 'For new imports.');
  folder('Book export folder', 'bookExportFolder', 'Exports/Books', 'Default for EPUB and Markdown ZIP exports.');
  new Setting(host).setName('Keep book annotation attachments with each book').setDesc('Store recordings and files per book. Shared originals are kept.')
    .addToggle(toggle => toggle.setValue(plugin.settings.bookAnnotationAttachments !== false).onChange(async value => { plugin.settings.bookAnnotationAttachments = value; await plugin.saveSettings(); }));
  folder('Book annotation subfolder', 'bookAnnotationFolder', 'annotation', 'Relative to each book folder.');
  new Setting(host).setName('Use shared storage layout for future saves').setDesc('Use the shared folder for recordings, subtitles and book exports.')
    .addButton(button => button.setButtonText('Apply shared layout').onClick(async () => {
      const previous = { recordingsFolder: plugin.settings.recordingsFolder, subtitleStorageFolder: plugin.settings.subtitleStorageFolder, bookExportFolder: plugin.settings.bookExportFolder };
      try {
        const root = noteAttachmentFolder(plugin.settings.noteAttachmentsFolder || DEFAULT_NOTE_ATTACHMENTS);
        plugin.settings.recordingsFolder = `${root}/voice`;
        plugin.settings.subtitleStorageFolder = `${root}/subtitles`;
        plugin.settings.bookExportFolder = `${root}/exports/books`;
        await plugin.saveSettings();
        // Redraw the settings tab without resetting the selected section.
        host.empty(); displayStorageSettings(host, plugin);
      } catch (error) { Object.assign(plugin.settings, previous); new Notice(`Storage settings were not saved: ${String(error)}`); }
    }));
  new Setting(host).setName('Recordings').setHeading();
  new Setting(host).setName('Delete recording with its last Markdown reference').setDesc('Shared recordings are kept. Undo is available until compaction.')
    .addToggle(toggle => toggle.setValue(plugin.settings.voiceDeleteWithMarkdown !== false).onChange(async value => { plugin.settings.voiceDeleteWithMarkdown = value; await plugin.saveSettings(); }));
  new Setting(host).setName('Voice database').setDesc('Manage recordings and compact the database.')
    .addButton(button => button.setButtonText('Manage recordings').onClick(() => openVoiceManager(plugin)));
}
