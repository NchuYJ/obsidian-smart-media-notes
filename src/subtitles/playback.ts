export interface TranscriptPlaybackState {
  sources: readonly string[];
  time: number | null;
}

export function normalizeTranscriptSource(source: string): string {
  const path = source.trim().replace(/^(?:vault:\/\/|__system__:)/i, "").replace(/\\/g, "/");
  return /^[a-z]:\//i.test(path) ? path.toLowerCase() : path;
}

/** A session prevents late progress/unload callbacks from controlling another video. */
export class TranscriptPlayback {
  private session = 0;
  private state: TranscriptPlaybackState = { sources: [], time: null };
  private readonly listeners = new Set<(state: TranscriptPlaybackState) => void>();

  begin(sources: string[], time: number): number {
    this.session++;
    this.state = { sources: [...new Set(sources.filter(Boolean).map(normalizeTranscriptSource))], time: null };
    this.update(this.session, time);
    return this.session;
  }

  update(session: number, time: number): void {
    if (session !== this.session || !Number.isFinite(time) || time < 0) return;
    this.state = { ...this.state, time };
    this.emit();
  }

  stop(session: number): void {
    if (session !== this.session) return;
    this.session++;
    this.state = { sources: [], time: null };
    this.emit();
  }

  subscribe(listener: (state: TranscriptPlaybackState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => { this.listeners.delete(listener); };
  }

  dispose(): void {
    this.state = { sources: [], time: null };
    this.session++;
    this.emit();
    this.listeners.clear();
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.state);
  }
}
