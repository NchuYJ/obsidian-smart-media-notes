import { isBilibiliUrl, isYouTubeUrl } from '../utils';

export const SITE_OPTIONS = {
  youtube: 'YouTube',
  vimeo: 'Vimeo',
  ted: 'TED',
  dailymotion: 'Dailymotion',
  twitch: 'Twitch',
  social: 'X / Twitter / Instagram',
  other: 'Other sites',
  bilibili: 'Bilibili',
};

export type YtdlpSite = keyof typeof SITE_OPTIONS;
export type SitePreferences = Partial<Record<YtdlpSite, boolean>>;

export const SITE_TIPS: Record<YtdlpSite, string> = {
  youtube: 'MP4 first, then H.264 with M4A.',
  bilibili: 'Prefer separate H.264 and M4A tracks.',
  vimeo: 'MP4 first, then HLS.',
  ted: 'Prefer MP4 for talks.',
  dailymotion: 'HLS first, then MP4.',
  twitch: 'Prefer HLS for streams and replays.',
  social: 'Prefer combined MP4 for clips.',
  other: 'MP4 or WebM, then HLS.',
};

export function ytdlpSite(source: string): YtdlpSite {
  if (isYouTubeUrl(source)) return 'youtube';
  if (isBilibiliUrl(source)) return 'bilibili';
  let host: string;
  try { host = new URL(source).hostname.toLowerCase(); } catch { return 'other'; }
  const matches = (...domains: string[]) => domains.some(d => host === d || host.endsWith('.' + d));
  if (matches('vimeo.com')) return 'vimeo';
  if (matches('ted.com')) return 'ted';
  if (matches('dailymotion.com', 'dai.ly')) return 'dailymotion';
  if (matches('twitch.tv')) return 'twitch';
  if (matches('x.com', 'twitter.com', 'instagram.com')) return 'social';
  return 'other';
}

export function normalizeYtdlpQuality(value?: string): string {
  return value && ['best', '1080', '720', '480', '360'].includes(value) ? value : 'auto';
}

export const YTDLP_BASE_ARGS = ['--dump-single-json', '--skip-download', '--no-playlist'] as const;

// Keep the existing selector and automatic retry for vaults without site overrides.
function defaultSelector(site: YtdlpSite, quality: string): string {
  const av = '[vcodec!=none][acodec!=none]';
  const mp4 = '[ext=mp4]' + av;
  const webm = '[ext=webm]' + av;
  if (quality === 'auto') {
    return site === 'youtube'
      ? ['best[protocol=https]' + mp4, 'best[protocol=http]' + mp4, 'best' + mp4, 'best' + webm].join('/')
      : ['best' + mp4, 'best' + webm, 'best[protocol*=m3u8][vcodec!=none]', 'best[vcodec!=none]'].join('/');
  }
  const cap = quality === 'best' ? '' : '[height<=' + quality + ']';
  return [mp4, webm, av].map(filter => 'best' + filter + cap).join('/');
}

function recommendedSelector(site: YtdlpSite, quality: string): string {
  const cap = /^\d+$/.test(quality) ? '[height<=' + quality + ']' : '';
  const mp4 = 'best[protocol=https][ext=mp4]';
  const webm = 'best[protocol=https][ext=webm]';
  const hls = 'best[protocol*=m3u8]';
  if (site === 'youtube' || site === 'bilibili') {
    const pair = 'bv[protocol=https][vcodec^=avc1]' + cap + '+ba[protocol=https][ext=m4a]';
    return (site === 'bilibili' ? [pair, mp4 + cap, webm + cap] : [mp4 + cap, pair, webm + cap]).join('/');
  }
  const formats = {
    vimeo: [mp4, hls, webm],
    ted: [mp4, 'best[ext=mp4]', hls],
    dailymotion: [hls, mp4, webm],
    twitch: [hls, mp4],
    social: [mp4, 'best[ext=mp4]', webm],
    other: [mp4, webm, hls, 'best'],
  };
  return formats[site].map(format => format + cap).join('/');
}

export function ytdlpArgs(site: YtdlpSite, value?: string, recommended = false): string[] {
  const quality = normalizeYtdlpQuality(value);
  const selector = recommended ? recommendedSelector : defaultSelector;
  return [...YTDLP_BASE_ARGS, '-f', selector(site, quality)];
}
