/** Vault-backed append journal, independent of VocabLab and native Node modules. */
export interface VoiceClip {
  id: string; created: number; updated: number; title: string; mime: string; audio: string;
}
export interface VoiceAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  append(path: string, data: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  stat(path: string): Promise<{ mtime: number; size: number } | null>;
  rename(from: string, to: string): Promise<void>;
}
const ID = /^[a-f\d-]{36}$/i;
export const MAX_VOICE_BYTES = 32 * 1024 * 1024;
export function databasePath(path: string): string {
  const value = path.replace(/\\/g, '/');
  if (!value || /[:\x00-\x1f#?%]/.test(value) || value.startsWith('/') || value.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('Invalid vault voice database path.');
  return value;
}
export const voiceReference = (path: string, id: string): string => {
  if (!ID.test(id)) throw new Error('Invalid voice recording ID.');
  return `smn-db:${encodeURIComponent(databasePath(path))}#${id}`;
};
export function parseVoiceReference(value: string): { path: string; id: string } | undefined {
  const match = /^smn-db:([^\s#]+)#([a-f\d-]{36})$/i.exec(value.trim());
  if (!match) return undefined;
  try { return { path: databasePath(decodeURIComponent(match[1])), id: match[2] }; } catch { return undefined; }
}
export function audioExtension(mime: string): string {
  return ({ 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac', 'audio/flac': 'flac' } as Record<string, string>)[mime.split(';')[0].trim().toLowerCase()] || '';
}
function validClip(c: VoiceClip): boolean {
  return !!c && ID.test(c.id) && Number.isSafeInteger(c.created) && Number.isSafeInteger(c.updated)
    && typeof c.title === 'string' && c.title.length <= 1000 && typeof c.mime === 'string' && !!audioExtension(c.mime)
    && typeof c.audio === 'string' && c.audio.length > 0 && c.audio.length <= Math.ceil(MAX_VOICE_BYTES / 3) * 4
    && c.audio.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(c.audio);
}
export async function encodeAudio(blob: Blob): Promise<{ audio: string; mime: string }> {
  if (!blob.size || blob.size > MAX_VOICE_BYTES || !audioExtension(blob.type)) throw new Error('Use an audio recording between 1 byte and 32 MiB.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { audio: btoa(raw), mime: blob.type };
}
export function clipBytes(clip: VoiceClip): Uint8Array {
  return Uint8Array.from(atob(clip.audio), ch => ch.charCodeAt(0));
}
export class VoiceDatabase {
  private queue: Promise<unknown> = Promise.resolve();
  private records = new Map<string, VoiceClip>();
  private recoverable = new Map<string, VoiceClip>();
  private stamp = '';
  private loaded = false;
  private damaged = 0;
  get damagedRecords(): number { return this.damaged; }
  private active = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;
  constructor(private fs: VoiceAdapter, readonly path: string) { databasePath(path); }
  private lock<T>(task: () => Promise<T>): Promise<T> {
    this.active++;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const result = this.queue.then(task); this.queue = result.catch(() => undefined);
    return result.finally(() => {
      if (--this.active) return;
      this.idleTimer = setTimeout(() => this.release(), 60_000);
      // Node tests should not stay alive for the browser cache timer.
      (this.idleTimer as unknown as { unref?: () => void }).unref?.();
    });
  }
  private async fingerprint(): Promise<string> {
    const stat = await this.fs.stat(this.path); return stat ? `${stat.mtime}:${stat.size}` : '';
  }
  private async load(): Promise<void> {
    const stamp = await this.fingerprint();
    if (this.loaded && stamp === this.stamp) return;
    const records = new Map<string, VoiceClip>(), recoverable = new Map<string, VoiceClip>(); let damaged = 0;
    if (stamp) {
      const stat = await this.fs.stat(this.path);
      if (stat && stat.size > 512 * 1024 * 1024) throw new Error('Voice database exceeds 512 MiB. Choose a new recordings folder for new recordings.');
      const data = await this.fs.read(this.path);
      for (const line of data.split('\n')) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (row.v !== 1) throw new Error();
          if (row.op === 'put' && validClip(row.clip)) { records.set(row.clip.id, row.clip); recoverable.delete(row.clip.id); }
          else if (row.op === 'delete' && typeof row.id === 'string' && ID.test(row.id)) {
            if (row.recoverable && records.has(row.id)) recoverable.set(row.id, records.get(row.id)!);
            else if (!row.recoverable) recoverable.delete(row.id);
            records.delete(row.id);
          }
          else throw new Error();
        } catch { damaged++; }
      }
    }
    if (await this.fingerprint() !== stamp) throw new Error('Voice database changed during reading. Retry after sync completes.');
    this.records = records; this.recoverable = recoverable; this.damaged = damaged; this.stamp = stamp; this.loaded = true;
  }
  private async append(row: unknown): Promise<void> {
    // Do not compound damage or overwrite concurrent sync changes.
    if (this.damaged) throw new Error(`Voice database has ${this.damaged} invalid record(s). Restore a backup before modifying it.`);
    const parts = this.path.split('/'); parts.pop(); let dir = '';
    for (const part of parts) { dir = dir ? dir + '/' + part : part; if (!(await this.fs.exists(dir))) await this.fs.mkdir(dir); }
    if (await this.fingerprint() !== this.stamp) throw new Error('Voice database changed. Retry after sync completes.');
    const data = '\n' + JSON.stringify(row) + '\n';
    try {
      if (this.stamp) await this.fs.append(this.path, data); else await this.fs.write(this.path, data);
      this.stamp = await this.fingerprint();
    } catch (error) { this.loaded = false; throw error; }
  }
  list(): Promise<Array<Omit<VoiceClip, 'audio'>>> {
    return this.lock(async () => { await this.load(); return [...this.records.values()].map(({ audio, ...meta }) => meta).sort((a, b) => b.created - a.created); });
  }
  get(id: string): Promise<VoiceClip | undefined> {
    return this.lock(async () => { await this.load(); const clip = this.records.get(id); return clip && { ...clip }; });
  }
  save(blob: Blob, title = 'Voice note'): Promise<VoiceClip> {
    return this.lock(async () => {
      await this.load(); const time = Date.now();
      const clip = { id: crypto.randomUUID(), created: time, updated: time, title, ...await encodeAudio(blob) };
      if (!validClip(clip)) throw new Error('Unsupported recording.');
      await this.append({ v: 1, op: 'put', clip }); this.records.set(clip.id, clip); return { ...clip };
    });
  }
  copy(clip: VoiceClip): Promise<VoiceClip> {
    return this.lock(async () => {
      await this.load(); if (!validClip(clip)) throw new Error('Invalid source recording.');
      const existing = this.records.get(clip.id);
      if (existing) {
        if (existing.audio !== clip.audio || existing.mime !== clip.mime || existing.title !== clip.title) throw new Error('A different recording already uses this ID in the destination database.');
        return { ...existing };
      }
      await this.append({ v: 1, op: 'put', clip }); this.records.set(clip.id, { ...clip }); this.recoverable.delete(clip.id); return { ...clip };
    });
  }
  update(id: string, change: { title?: string; blob?: Blob }): Promise<void> {
    return this.lock(async () => {
      await this.load(); const previous = this.records.get(id); if (!previous) throw new Error('Recording is missing.');
      const clip = { ...previous, ...(change.blob ? await encodeAudio(change.blob) : {}), title: change.title ?? previous.title, updated: Date.now() };
      if (!validClip(clip)) throw new Error('Invalid recording update.');
      await this.append({ v: 1, op: 'put', clip }); this.records.set(id, clip);
    });
  }
  delete(id: string, recoverable = false): Promise<void> {
    return this.lock(async () => {
      await this.load(); const clip = this.records.get(id);
      if (!clip && (recoverable || !this.recoverable.has(id))) return;
      await this.append({ v: 1, op: 'delete', id, recoverable });
      if (recoverable && clip) this.recoverable.set(id, clip); else this.recoverable.delete(id);
      this.records.delete(id);
    });
  }
  /** Restore only automatic reference removals, never an explicit manager deletion. */
  restore(id: string): Promise<boolean> {
    return this.lock(async () => {
      await this.load(); const clip = this.recoverable.get(id); if (!clip) return false;
      await this.append({ v: 1, op: 'put', clip }); this.records.set(id, clip); this.recoverable.delete(id); return true;
    });
  }
  /** Explicit maintenance only. Keep a recoverable snapshot before replacing the journal. */
  compact(): Promise<string> {
    return this.lock(async () => {
      await this.load(); if (!this.stamp || this.damaged) throw new Error('Cannot compact an absent or damaged database.');
      const suffix = crypto.randomUUID(), temp = `${this.path}.${suffix}.tmp`, backup = `${this.path}.${suffix}.bak`;
      await this.fs.write(temp, [...this.records.values()].map(clip => JSON.stringify({ v: 1, op: 'put', clip })).join('\n') + '\n');
      if (await this.fingerprint() !== this.stamp) throw new Error('Voice database changed. Compaction cancelled; temporary snapshot retained.');
      await this.fs.rename(this.path, backup);
      try { await this.fs.rename(temp, this.path); }
      catch (error) { await this.fs.rename(backup, this.path); throw error; }
      this.loaded = false; return backup;
    });
  }
  release(): void { if (this.idleTimer) clearTimeout(this.idleTimer); this.idleTimer = undefined; this.records.clear(); this.recoverable.clear(); this.loaded = false; }
}
