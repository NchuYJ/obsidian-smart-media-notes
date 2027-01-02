export interface StreamFormat {
  format_id?: string; language?: string;
  url?: string; ext?: string; protocol?: string; vcodec?: string; acodec?: string;
  width?: number; height?: number; tbr?: number; abr?: number; has_drm?: boolean;
  language_preference?: number; preference?: number; requested_formats?: StreamFormat[];
}
export interface StreamInfo extends StreamFormat {
  title?: string; extractor?: string;
  formats?: StreamFormat[]; requested_downloads?: StreamFormat[];
}

/** Separate audio/video must be HTTP files, never manifests or fragments. */
export function splitTracks(formats: StreamFormat[]) {
  const usable = formats.filter(f => f.url && /^https?:\/\//i.test(f.url) && !f.has_drm
    && (!f.protocol || /^https?$/.test(f.protocol)) && !/\.(m3u8|mpd)(?:[?#]|$)|\/manifest\//i.test(f.url));
  const videos = usable.filter(format => format.vcodec && format.vcodec !== 'none' && format.acodec === 'none'
    && ['mp4', 'webm'].includes(format.ext ?? ''));
  const audios = usable.filter(format => format.acodec && format.acodec !== 'none' && format.vcodec === 'none'
    && ['m4a', 'mp4', 'webm', 'opus'].includes(format.ext ?? ''));
  const videoScore = (f: StreamFormat) => (f.height ?? 0) * 10000 + (/^(avc|h264)/.test(f.vcodec ?? '') ? 1000 : 0) + (f.tbr ?? 0);
  const audioScore = (f: StreamFormat) => (f.language_preference ?? 0) * 10000 + (f.preference ?? 0) * 1000 + (f.ext === 'm4a' ? 500 : 0) + (f.abr ?? f.tbr ?? 0);
  videos.sort((a,b) => videoScore(b) - videoScore(a));
  audios.sort((a,b) => audioScore(b) - audioScore(a));
  return { videos, audios };
}

/** The video clock drives both streams, including subtitle seeks, rate and volume. */
export function bindSplitAudio(video: HTMLMediaElement, audio: HTMLAudioElement, onError: (message: string) => void): () => void {
  let disposed = false, failed = false, starting = false, waiting = false, internalPause = false, wantsPlay = !video.paused;
  const listeners: Array<() => void> = [];
  const listen = (target: HTMLMediaElement, event: string, handler: () => void) => {
    target.addEventListener(event, handler); listeners.push(() => target.removeEventListener(event, handler));
  };
  const fail = () => { if (!disposed && !failed) { failed = true; video.pause(); audio.pause(); onError('The separate audio stream could not play. Refresh the direct URLs or use the original page player.'); } };
  const align = (force = false) => {
    audio.playbackRate = video.playbackRate; audio.volume = video.volume; audio.muted = video.muted;
    if (audio.readyState >= 1 && (force || Math.abs(audio.currentTime - video.currentTime) > 0.25)) {
      try { audio.currentTime = video.currentTime; } catch { /* Metadata/seek range may not be ready yet. */ }
    }
  };
  const playAudio = () => {
    if (disposed || failed || starting || video.paused || video.seeking || video.ended) return;
    align();
    if (!audio.paused) return;
    starting = true;
    void audio.play().catch(error => {
      if ((error as DOMException)?.name !== 'AbortError') fail();
    }).finally(() => { starting = false; if (disposed || video.paused) audio.pause(); });
  };
  listen(video, 'play', () => { wantsPlay = true; align(true); playAudio(); });
  listen(video, 'playing', () => { waiting = false; playAudio(); });
  listen(video, 'pause', () => { if (internalPause) internalPause = false; else wantsPlay = false; audio.pause(); });
  listen(video, 'ended', () => { wantsPlay = false; audio.pause(); });
  listen(video, 'waiting', () => audio.pause());
  listen(video, 'seeking', () => { audio.pause(); align(true); });
  listen(video, 'seeked', () => { align(true); playAudio(); });
  listen(video, 'timeupdate', () => { align(); playAudio(); });
  listen(video, 'ratechange', () => align()); listen(video, 'volumechange', () => align());
  listen(audio, 'loadedmetadata', () => { align(true); playAudio(); });
  listen(audio, 'waiting', () => {
    if (video.paused || !wantsPlay) return;
    waiting = true; internalPause = true; video.pause();
  });
  listen(audio, 'canplay', () => {
    if (waiting && wantsPlay && !disposed && !failed) { waiting = false; void video.play().catch(fail); }
    else playAudio();
  });
  listen(audio, 'error', fail);
  align(true); playAudio();
  return () => { disposed = true; listeners.forEach(remove => remove()); audio.pause(); video.pause(); };
}
