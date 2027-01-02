import { isAudioFile, isHlsUrl, isYouTubeUrl } from '../utils';
import { splitTracks, type StreamFormat, type StreamInfo } from './splitStreams';
import { normalizeYtdlpQuality } from './ytdlp';

export interface DirectUrlCandidate {
  url: string;
  audioUrl?: string;
  mediaKind: 'video' | 'hls' | 'audio';
}

interface Track {
  url: string;
  id: string;
  label: string;
  expires: number;
}
interface VideoChoice extends Track {
  kind: DirectUrlCandidate['mediaKind'] | 'split';
}
export interface FormatMenu {
  videos: VideoChoice[];
  audio: Track[];
}

export function linkExpiry(url: string): number {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return 0;
    const params = parsed.searchParams;
    const seconds = Number(params.get('expire') || params.get('deadline'));
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000 - 300000;
  } catch { return 0; }
  return Date.now() + 6 * 3600000;
}

function track(f: StreamFormat, index: number, audio: boolean, type?: string): Track {
  const codec = (audio ? f.acodec : f.vcodec)?.split('.')[0];
  const id = String(f.format_id || '');
  const bitrate = audio ? f.abr || f.tbr : f.tbr;
  const parts = [audio ? f.language : f.height && f.height + 'p', type, f.ext?.toUpperCase(), codec,
    bitrate && Math.round(bitrate) + ' kbps', '#' + (id || index + 1)];
  return { url: f.url!, id, label: parts.filter(Boolean).join(' · '), expires: linkExpiry(f.url!) };
}

// Keep the selected URL in the vault. Other temporary URLs remain in memory.
export function formatMenu(info: StreamInfo, source: string, quality?: string, preferPair = false, allowSingleTracks = false): FormatMenu {
  const limit = Number(normalizeYtdlpQuality(quality)) || Infinity;
  const youtube = isYouTubeUrl(source);
  const primary = [info, ...(info.requested_downloads ?? [])];
  const requestedTracks = primary.flatMap(f => f.requested_formats ?? []);
  const candidates = [...primary, ...requestedTracks, ...(info.formats ?? [])];
  const seen = new Set<string>();
  const formats = candidates.filter(f => {
    if (!f.url || seen.has(f.url) || f.has_drm || !/^https?:\/\//i.test(f.url) ||
        (f.height ?? 0) > limit || linkExpiry(f.url) <= Date.now()) return false;
    if (/\.mpd(?:[?#]|$)/i.test(f.url) || (f.protocol && !/^(?:https?|m3u8(?:_native)?)$/.test(f.protocol))) return false;
    if (youtube && (isHlsUrl(f.url) || f.protocol?.includes('m3u8') || /\/manifest\/hls_|\/hls_playlist\//i.test(f.url))) return false;
    seen.add(f.url);
    return true;
  });
  const { videos, audios } = splitTracks(formats);
  const requested = new Set(requestedTracks.map(f => f.url));
  if (preferPair) {
    for (const list of [videos, audios]) list.sort((a,b) => Number(requested.has(b.url)) - Number(requested.has(a.url)));
  }
  const audio = audios.map((f,i) => track(f,i,true));
  const split: VideoChoice[] = audio.length ? videos.map((f,i) => ({
    ...track(f, i, false, 'Separate tracks'), kind: 'split',
  })) : [];
  const single: VideoChoice[] = [];
  const combined = formats.filter(f => {
    if (f.vcodec === 'none') return isAudioFile(source) && f.acodec !== 'none';
    if (f.acodec === 'none') return false;
    return f.vcodec || f.width || f.height || isHlsUrl(f.url!) || f.protocol?.includes('m3u8') ||
      /\.(mp4|m4v|webm|mov)(?:[/?#]|$)/i.test(f.url!);
  });
  const score = (f: StreamFormat) => (primary.includes(f) ? 100000 : 0) +
    (f.ext === 'mp4' ? 500 : f.ext === 'webm' ? 260 : 0) + Math.min(f.height || 0,1080) + Math.min(f.tbr || 0,4000)/10;
  combined.sort((a,b) => score(b) - score(a)).forEach((f,i) => {
    const hls = isHlsUrl(f.url!) || f.protocol?.includes('m3u8');
    const kind = hls ? 'hls' : f.vcodec === 'none' ? 'audio' : 'video';
    const type = hls ? 'HLS' : kind === 'audio' ? 'Audio' : 'Combined';
    single.push({ ...track(f, i, kind === 'audio', type), kind });
  });
  if (allowSingleTracks && !split.length && !isAudioFile(source)) {
    videos.forEach((f, i) => single.push({ ...track(f, i, false, 'Video only'), kind: 'video' }));
    audios.forEach((f, i) => single.push({ ...track(f, i, true, 'Audio only'), kind: 'audio' }));
  }
  const pairFirst = preferPair && !!split[0] && requested.has(split[0].url) && requested.has(audio[0]?.url);
  return { videos: pairFirst ? [...split, ...single] : [...single, ...split], audio };
}

export function chooseFormat(menu: FormatMenu, videoIndex = 0, audioIndex = 0) {
  const v = menu.videos[videoIndex];
  const a = menu.audio[audioIndex];
  if (!v || v.expires <= Date.now()) return null;
  if (v.kind === 'split' && (!a || a.expires <= Date.now())) return null;
  const candidate: DirectUrlCandidate = v.kind === 'split'
    ? { url: v.url, audioUrl: a.url, mediaKind: 'video' }
    : { url: v.url, mediaKind: v.kind };
  return { candidate, videoId: v.id, audioId: v.kind === 'split' ? a.id : undefined, label: v.label };
}
