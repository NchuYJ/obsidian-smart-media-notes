import { DEFAULT_SETTINGS, type SmartMediaNotesSettings } from '../settings';
import { annotationAppearance } from '../documents/annotationAppearance';

/** Disk values differ from runtime settings: JSON cannot persist a Map. */
export interface PersistedSettingsData extends Partial<Omit<SmartMediaNotesSettings, 'urlStartTimeMap'>> {
  urlStartTimeMap?: Record<string, number>;
  experimentalBilibiliDirectPlayback?: boolean;
  youtubeDirectPlayback?: boolean;
  youtubeDlpPath?: string;
}

export function restorePluginSettings(data: PersistedSettingsData | null): SmartMediaNotesSettings {
  const saved = { ...data };
  Reflect.deleteProperty(saved, 'youtubeDirectResolver');
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    ...annotationAppearance(data || {}),
    bilibiliPlayback: data?.bilibiliPlayback === 'cookie' || data?.bilibiliPlayback === 'ytdlp' ? data.bilibiliPlayback
      : !data?.bilibiliPlayback && data?.experimentalBilibiliDirectPlayback ? 'cookie' : 'original',
    directPlayback: data?.directPlayback ?? data?.youtubeDirectPlayback ?? DEFAULT_SETTINGS.directPlayback,
    ytdlpPath: data?.ytdlpPath || data?.youtubeDlpPath || DEFAULT_SETTINGS.ytdlpPath,
    ytdlpQuality: data?.ytdlpQuality || DEFAULT_SETTINGS.ytdlpQuality,
    urlStartTimeMap: new Map(Object.entries(data?.urlStartTimeMap || {}).filter(([, value]) => Number.isFinite(value) && value >= 0)),
    subtitleLibrary: {},
    subtitleFileMap: { ...data?.subtitleFileMap },
    directPlaybackOverrides: { ...data?.directPlaybackOverrides },
    rssSubscriptions: [...(data?.rssSubscriptions || [])],
    mediaFolders: [...(data?.mediaFolders || [])],
    timestampCollection: [...(data?.timestampCollection || [])],
  };
}
