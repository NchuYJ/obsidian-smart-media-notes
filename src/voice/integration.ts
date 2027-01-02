import { Notice, TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { MAX_VOICE_BYTES, parseVoiceReference, voiceReference } from './database';
import { voiceBlocks } from './markdown';
import { registerVoiceReferences } from './references';
import { registerVoicePlayer } from './player';
import { openVoiceManager } from './manager';
export { openVoiceManager } from './manager';
export { VoiceLibrary } from './library';
export { voiceBlocks } from './markdown';

export function registerVoice(plugin: SmartMediaNotesPlugin): void {
  plugin.register(() => plugin.voiceLibrary.dispose());
  registerVoiceReferences(plugin);
  registerVoicePlayer(plugin);
  plugin.addCommand({ id: 'manage-voice-recordings', name: 'Manage voice database', icon: 'audio-lines', callback: () => openVoiceManager(plugin) });
  plugin.addCommand({ id: 'migrate-note-voice-recordings', name: 'Move this note’s legacy voice recordings into database', icon: 'database', editorCallback: async (editor, info) => {
    if (!info.file) return;
    const targetFile = info.file;
    const snapshot = editor.getValue(), replacements: Array<{ start: number; end: number; text: string }> = [];
    try {
      const db = plugin.voiceLibrary.database();
      for (const block of voiceBlocks(snapshot)) {
        if (parseVoiceReference(block.reference)) continue;
        const file = plugin.app.vault.getAbstractFileByPath(block.reference);
        if (!(file instanceof TFile)) throw new Error(`Missing original: ${block.reference}`);
        const mime = ({ webm: 'audio/webm', ogg: 'audio/ogg', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac' } as Record<string, string>)[file.extension];
        if (!mime || file.stat.size > MAX_VOICE_BYTES) throw new Error(`Unsupported or oversized original: ${file.path}`);
        const clip = await db.save(new Blob([await plugin.app.vault.readBinary(file)], { type: mime }), file.basename);
        replacements.push({ start: block.start, end: block.end, text: `\`\`\`voice-bar\n${voiceReference(db.path, clip.id)}\n\`\`\`\n` });
      }
      if (info.file !== targetFile || editor.getValue() !== snapshot) throw new Error('Note changed. Original links were retained; saved copies are in Manage voice database.');
      for (const replacement of replacements.reverse()) editor.replaceRange(replacement.text, editor.offsetToPos(replacement.start), editor.offsetToPos(replacement.end));
      new Notice(`Migrated ${replacements.length} voice reference(s). Original audio files were retained.`);
    } catch (error) { new Notice(String(error)); }
  } });
}
