import { MarkdownView, Modal, Notice, Setting } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { clipBytes, parseVoiceReference, voiceReference } from './database';
import { voiceDatabaseForNote } from '../notes/context';
import { voiceBlocks } from './markdown';

export function openVoiceManager(plugin: SmartMediaNotesPlugin): void {
  try {
    const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
    let path = plugin.voiceLibrary.defaultPath;
    if (view?.file) {
      const text = view.editor.getValue(), line = view.editor.getCursor('from').line;
      const offset = view.editor.posToOffset({ line, ch: 0 });
      const block = voiceBlocks(text).find(block => offset >= block.start && offset < block.end);
      path = (block && parseVoiceReference(block.reference)?.path) || voiceDatabaseForNote(plugin, view.file, text, line);
    }
    new VoiceManager(plugin, path).open();
  } catch (error) { new Notice(String(error)); }
}

class VoiceManager extends Modal {
  constructor(private plugin: SmartMediaNotesPlugin, private path = plugin.voiceLibrary.defaultPath) { super(plugin.app); }
  private player?: HTMLAudioElement;
  private generation = 0;
  private limit = 50;
  private stopPlayback(): void {
    const audio = this.player;
    if (!audio) return;
    this.player = undefined;
    audio.pause();
    URL.revokeObjectURL(audio.src);
    audio.removeAttribute('src');
    audio.load();
    audio.remove();
  }
  onClose(): void { this.generation++; this.stopPlayback(); this.contentEl.empty(); }
  onOpen(): void {
    this.contentEl.addClass('smn-dialog', 'smn-voice-manager');
    void this.render().catch(error => new Notice(String(error)));
  }
  private async render(): Promise<void> {
    const generation = ++this.generation;
    this.stopPlayback();
    this.contentEl.empty();
    this.setTitle('Voice database');
    const database = new Setting(this.contentEl).setName('Recordings').setDesc(this.path);
    const db = this.plugin.voiceLibrary.database(this.path), clips = await db.list();
    if (generation !== this.generation) return;
    database.setName(clips.length === 1 ? '1 recording' : `${clips.length} recordings`);
    if (db.damagedRecords) this.contentEl.createEl('p', { cls: 'mod-warning', text: `${db.damagedRecords} damaged database record(s). The list contains readable recordings only. Restore a backup before editing this database.` });
    for (const clip of clips.slice(0, this.limit)) {
      const row = this.contentEl.createDiv({ cls: 'smn-recording-row' });
      const status = row.createSpan({ cls: 'setting-item-description', attr: { role: 'status' } });
      const picker = row.createEl('input', { type: 'file', cls: 'smn-hidden-audio', attr: { accept: 'audio/*', 'aria-label': 'Replace recording audio' } });
      picker.addEventListener('change', () => { void (async () => {
        const file = picker.files?.[0]; if (!file) return;
        try {
          await db.update(clip.id, { blob: file });
          if (this.player?.parentElement === row) this.stopPlayback();
          status.setText('Audio replaced. Existing references keep the same ID.');
        }
        catch (error) { status.setText(String(error)); }
        picker.value = '';
      })(); });
      let title = clip.title;
      const safe = (action: () => Promise<void>, message = '') => async () => {
        try { await action(); status.setText(message); } catch (error) { status.setText(String(error)); }
      };
      new Setting(row).setName(new Date(clip.created).toLocaleString()).setDesc(clip.id)
        .addText(input => input.setValue(title).onChange(value => { title = value; }))
        .addButton(button => button.setButtonText('Rename').onClick(safe(() => db.update(clip.id, { title }), 'Saved')))
        .addButton(button => button.setButtonText('Replace audio').onClick(() => picker.click()))
        .addButton(button => button.setButtonText('Play').onClick(safe(async () => {
          const value = await db.get(clip.id); if (!value) throw new Error('Recording missing.');
          if (generation !== this.generation) return;
          this.stopPlayback();
          const url = URL.createObjectURL(new Blob([new Uint8Array(clipBytes(value)).buffer], { type: value.mime }));
          this.player = row.createEl('audio', { attr: { controls: '', src: url } });
          await this.player.play();
        })))
        .addButton(button => button.setButtonText('Insert reference').onClick(() => {
          const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
          if (view?.getMode() === 'source') { view.editor.replaceSelection(`\n\n\`\`\`voice-bar\n${voiceReference(this.path, clip.id)}\n\`\`\`\n\n`); this.close(); }
          else new Notice('Open a Markdown editor first.');
        }));
      let confirmed = false;
      new Setting(row).setName('Delete this recording everywhere')
        .addToggle(toggle => toggle.onChange(value => { confirmed = value; }))
        .addButton(button => button.setButtonText('Delete').setWarning().onClick(safe(async () => {
          if (!confirmed) throw new Error('Enable the deletion toggle first.');
          await db.delete(clip.id); await this.render();
        })));
    }
    if (clips.length > this.limit) new Setting(this.contentEl).addButton(button => button.setButtonText('Show 50 more').onClick(async () => { this.limit += 50; await this.render(); }));
    new Setting(this.contentEl).setName('Compact database').setDesc('Creates a .bak copy and ends undo for deleted recordings.')
      .addButton(button => button.setButtonText('Compact + back up').onClick(async () => {
        button.setDisabled(true);
        try { new Notice(`Database compacted. Backup: ${await db.compact()}`); }
        catch (error) { new Notice(String(error)); }
        finally { button.setDisabled(false); }
      }));
  }
}
