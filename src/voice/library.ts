import { Editor, MarkdownView, Notice, type TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { audioExtension, clipBytes, databasePath, MAX_VOICE_BYTES, parseVoiceReference, VoiceDatabase, voiceReference } from './database';
import { voiceDatabaseForNote } from '../notes/context';
import { generalVoiceDatabasePath } from '../storage/paths';

export class VoiceLibrary {
  onReferenceRemoved?: (reference: string) => void;
  private databases = new Map<string, VoiceDatabase>();
  private recorder?: MediaRecorder;
  private stream?: MediaStream;
  private starting = false;
  private disposed = false;
  private pending?: Blob;
  private savedReference?: string;
  private saving = false;
  private target?: { editor: Editor; file: TFile };
  constructor(readonly plugin: SmartMediaNotesPlugin) {}
  get defaultPath(): string { return generalVoiceDatabasePath(this.plugin.settings); }
  database(path = this.defaultPath): VoiceDatabase {
    path = databasePath(path);
    let db = this.databases.get(path);
    if (!db) { db = new VoiceDatabase(this.plugin.app.vault.adapter, path); this.databases.set(path, db); }
    return db;
  }
  async asset(reference: string): Promise<{ path: string; bytes: Uint8Array } | undefined> {
    const ref = parseVoiceReference(reference); if (!ref) return;
    const db = this.database(ref.path); await db.restore(ref.id);
    const clip = await db.get(ref.id);
    return clip && { path: ref.path + '/' + clip.id + '.' + audioExtension(clip.mime), bytes: clipBytes(clip) };
  }
  async copyReference(reference: string, destination: string): Promise<string> {
    const ref = parseVoiceReference(reference); if (!ref) throw new Error('Not a database voice reference.');
    if (ref.path === destination) return reference;
    const source = this.database(ref.path); await source.restore(ref.id);
    const clip = await source.get(ref.id); if (!clip) throw new Error('Source recording is missing.');
    await this.database(destination).copy(clip);
    return voiceReference(destination, clip.id);
  }
  async start(editor: Editor | null): Promise<void> {
    if (this.pending) { new Notice('Save the pending voice recording before starting another.'); return; }
    if (this.starting || this.recorder) { new Notice('Voice recording is already running.'); return; }
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!editor || !view?.file || view.editor !== editor) { new Notice('Open the Markdown editor first.'); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { new Notice('Microphone recording is unavailable.'); return; }
    this.starting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.disposed) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      this.target = { editor, file: view.file };
      const recorder = new MediaRecorder(stream), chunks: Blob[] = []; let size = 0;
      this.recorder = recorder;
      recorder.ondataavailable = event => {
        if (!event.data.size) return;
        chunks.push(event.data); size += event.data.size;
        if (size >= MAX_VOICE_BYTES && recorder.state !== 'inactive') { recorder.stop(); new Notice('Recording size limit reached. Use Stop / save to save it.'); }
      };
      recorder.onerror = () => { stream.getTracks().forEach(track => track.stop()); new Notice('Voice recording failed.'); };
      recorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop()); this.stream = undefined;
        this.pending = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        this.recorder = undefined;
      };
      recorder.start(1000);
      new Notice('Voice recording started. Stop / save inserts it at the cursor in this note.');
    } catch (error) { this.stream?.getTracks().forEach(track => track.stop()); this.recorder = undefined; new Notice(String(error)); }
    finally { this.starting = false; }
  }
  async stop(editor: Editor): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    try { await this.savePending(editor); }
    finally { this.saving = false; }
  }
  private async savePending(editor: Editor): Promise<void> {
    const recorder = this.recorder;
    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>(resolve => { recorder.addEventListener('stop', () => resolve(), { once: true }); recorder.stop(); });
    }
    if (!this.pending) { new Notice('No recording is ready to save.'); return; }
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (this.target && (!view?.file || view.file !== this.target.file || editor !== this.target.editor)) {
      new Notice('Return to the note where recording started, then run Stop / save again. The recording is retained in memory.'); return;
    }
    try {
      const snapshot = editor.getValue();
      const from = editor.getCursor('from'), to = editor.getCursor('to');
      const path = view?.file ? voiceDatabaseForNote(this.plugin, view.file, snapshot, from.line) : this.defaultPath;
      if (!this.savedReference) {
        const db = this.database(path), clip = await db.save(this.pending);
        this.savedReference = voiceReference(db.path, clip.id);
      } else {
        this.savedReference = await this.copyReference(this.savedReference, path);
      }
      if (editor.getValue() !== snapshot || this.plugin.app.workspace.getActiveViewOfType(MarkdownView)?.file !== view?.file) throw new Error('The note changed while saving. Retry Stop / save at the intended position.');
      const currentFrom = editor.getCursor('from'), currentTo = editor.getCursor('to');
      if (currentFrom.line !== from.line || currentFrom.ch !== from.ch || currentTo.line !== to.line || currentTo.ch !== to.ch) throw new Error('The cursor moved while saving. Retry Stop / save at the intended position.');
      const reference = this.savedReference;
      editor.replaceSelection(`\n\n\`\`\`voice-bar\n${reference}\n\`\`\`\n\n`);
      this.pending = undefined; this.target = undefined; this.savedReference = undefined;
      new Notice('Recording saved in the voice database.');
    } catch (error) { new Notice(`Recording was not inserted: ${String(error)}. Retry Stop / save; the unsaved audio stays in memory.`); }
  }
  dispose(): void {
    this.disposed = true;
    if (this.recorder?.state !== 'inactive') this.recorder?.stop();
    this.stream?.getTracks().forEach(track => track.stop());
    if (this.pending) new Notice('An unsaved voice recording was still pending when Smart Media Notes was disabled.');
    this.databases.forEach(db => db.release());
  }
}
