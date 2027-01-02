export const bilibiliModes = { original: 'Original page', cookie: 'Cookie', ytdlp: 'yt-dlp' };
export type BilibiliMode = keyof typeof bilibiliModes;
export type PlaybackOverride = boolean | 'cookie';

export function bilibiliMode(defaultMode: BilibiliMode, override?: PlaybackOverride): BilibiliMode {
  if (override === undefined) return defaultMode;
  return override === 'cookie' ? 'cookie' : override ? 'ytdlp' : 'original';
}

export const trackModes = { both: 'Video + audio', video: 'Video only', audio: 'Audio only' };
export type TrackMode = keyof typeof trackModes;

export interface SavedTracks {
  directUrl: string;
  audioUrl?: string;
  trackMode?: TrackMode;
  mediaKind?: 'video' | 'audio' | 'hls';
  expiresAt: number;
  videoExpiresAt?: number;
  audioExpiresAt?: number;
}

/** Keep both signed URLs available when only one track is used on a device. */
export function playbackTracks(entry: SavedTracks) {
  const mode = entry.audioUrl ? entry.trackMode ?? 'both' : 'both';
  return {
    url: mode === 'audio' ? entry.audioUrl! : entry.directUrl,
    companion: mode === 'both' ? entry.audioUrl : undefined,
    audioOnly: mode === 'audio' || entry.mediaKind === 'audio',
    expiresAt: (mode === 'audio' ? entry.audioExpiresAt : mode === 'video' ? entry.videoExpiresAt : undefined)
      ?? entry.expiresAt,
  };
}
