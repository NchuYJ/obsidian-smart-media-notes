import React, { useRef, useState, useEffect } from "react";
import type { TFile } from "obsidian";
import {
  SubtitleCue,
  findCueAtTime,
  formatSecondsAsTimestamp,
  isAudioFile,
  isBilibiliUrl,
  isHlsUrl,
  toBilibiliEmbedUrl,
  isYouTubeUrl,
  toYouTubeEmbedUrl,
} from "../utils";
import EmbedPlayer from "./players/EmbedPlayer";
import HlsPlayer from "./players/HlsPlayer";
import NativePlayer from "./players/NativePlayer";
import type { PlayerHandle } from '../media/player';


export interface PlaylistInfo {
  files: TFile[];
  currentIndex: number;
}

export interface VideoContainerProps {
  url: string;
  setupPlayer: (player: PlayerHandle, setPlaying: (p: boolean) => void) => void;
  start?: number;
  setupError: (err: string) => void;
  subtitles?: SubtitleCue[];
  onSubtitleChange: (cue: SubtitleCue | null) => void;
  onPlaybackTimeChange?: (seconds: number) => void;
  showSubtitleOverlay?: boolean;
  showSubtitleBrowser?: boolean;
  subtitleOverlayFontSize?: string; // small / medium / large / xlarge
  playlist?: PlaylistInfo | null;
  onNavigatePlaylist?: (file: TFile) => void;
  isAudio?: boolean;
  // Direct URLs from yt-dlp often lack file extensions; avoid platform players.
  forceNativePlayer?: boolean;
  isHls?: boolean;
  audioUrl?: string;
  dictationMode?: boolean;
  dictationLoopCount?: number;
  dictationLoopGap?: number;
}


const VideoContainer: React.FC<VideoContainerProps> = ({
  url,
  setupPlayer,
  start,
  setupError,
  subtitles,
  onSubtitleChange,
  onPlaybackTimeChange,
  showSubtitleOverlay,
  showSubtitleBrowser,
  playlist,
  onNavigatePlaylist,
  isAudio: isAudioProp,
  subtitleOverlayFontSize = "large",
  dictationMode = false,
  dictationLoopCount = 0,
  dictationLoopGap = 0.5,
  forceNativePlayer = false,
  isHls,
  audioUrl,
}) => {
  const playerRef = useRef<PlayerHandle | null>(null);
  const subtitleListRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [activeSubtitle, setActiveSubtitle] = useState<SubtitleCue | null>(null);

  const loopCountRef = useRef(0);
  const loopPauseRef = useRef(false);

  useEffect(() => {
    loopCountRef.current = 0;
    loopPauseRef.current = false;
  }, [activeSubtitle?.start]);

  const audio = isAudioProp ?? isAudioFile(url);
  const hls = isHls || isHlsUrl(url);
  const bilibili = !hls && !forceNativePlayer && isBilibiliUrl(url);
  const youtube = !hls && !forceNativePlayer && isYouTubeUrl(url);
  const bilibiliEmbedUrl = bilibili ? toBilibiliEmbedUrl(url, start || 0) : null;
  const youtubeEmbedUrl = youtube ? toYouTubeEmbedUrl(url, start || 0) : null;

  const subtitleList = subtitles ?? [];


  useEffect(() => {
    setPlaying(false);
    if (bilibili || youtube) return;
    const timer = window.setTimeout(() => setPlaying(true), 400);
    return () => window.clearTimeout(timer);
  }, [bilibili, youtube, url]);



  useEffect(() => {
    if (activeSubtitle && subtitleListRef.current) {
      const el = subtitleListRef.current.querySelector('[data-active="true"]');
      if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeSubtitle]);


  const onReady = () => {
    if (!playerRef.current) return;
    if (start) playerRef.current.seekTo(start);
    setupPlayer(playerRef.current, setPlaying);
  };

  const handleProgress = (state: { playedSeconds: number }) => {
    const currentTime = state.playedSeconds || 0;
    onPlaybackTimeChange?.(currentTime);
    const nextSubtitle = findCueAtTime(subtitleList, currentTime);
    if (nextSubtitle?.start !== activeSubtitle?.start) {
      setActiveSubtitle(nextSubtitle);
      onSubtitleChange(nextSubtitle);
    }
    if (dictationMode && activeSubtitle && playerRef.current) {
      const endTime = activeSubtitle.end;
      const startTime = activeSubtitle.start;
      if (currentTime >= endTime && !loopPauseRef.current) {
        const maxCount = dictationLoopCount || 0;
        loopCountRef.current++;
        if (maxCount > 0 && loopCountRef.current >= maxCount) {
          const idx = subtitleList.findIndex((c) => c.start === activeSubtitle.start);
          if (idx >= 0 && idx < subtitleList.length - 1) {
            playerRef.current.seekTo(subtitleList[idx + 1].start);
          }
          loopCountRef.current = 0;
        } else {
          loopPauseRef.current = true;
          window.setTimeout(() => {
            if (playerRef.current) {
              playerRef.current.seekTo(startTime);
            }
            loopPauseRef.current = false;
          }, (dictationLoopGap || 0.5) * 1000);
        }
      }
    }
  };

  const handleSubtitleClick = (cue: SubtitleCue) => {
    setActiveSubtitle(cue);
    onSubtitleChange(cue);
    loopCountRef.current = 0;
    loopPauseRef.current = false;
    if (playerRef.current) playerRef.current.seekTo(cue.start);
  };

  const hasSubtitles = subtitles && subtitles.length > 0;
  const reserveSubtitleBanner = Boolean(dictationMode || showSubtitleOverlay);

  const subtitleItems = hasSubtitles
    ? subtitleList.map((cue, idx) => {
        const isActive = activeSubtitle && activeSubtitle.start === cue.start;
        return (
          <div
            key={idx}
            data-active={isActive ? "true" : "false"}
            onClick={() => handleSubtitleClick(cue)}
            className={isActive ? "smn-subtitle-row is-active" : "smn-subtitle-row"}
          >
            <span className="smn-subtitle-time">
              {formatSecondsAsTimestamp(cue.start)}
            </span>
            <span className="smn-subtitle-text">
              {cue.text}
            </span>
          </div>
        );
      })
    : null;

  return (
    <div
      className={`smn-video-container${dictationMode ? ' is-dictation' : ''}`}
      data-subtitle-size={subtitleOverlayFontSize}
    >
      <div
        className={
          audio
            ? "smn-player-wrapper is-audio"
            : bilibili
              ? "smn-player-wrapper is-embed"
              : "smn-player-wrapper"
        }
      >
        {hls ? (
          <HlsPlayer
            key={url}
            ref={playerRef}
            url={url}
            playing={playing}
            onReady={onReady}
            onProgress={handleProgress}
            progressInterval={200}
            onError={setupError}
          />
        ) : bilibili ? (
          <EmbedPlayer
            key={url}
            ref={playerRef}
            embedUrl={bilibiliEmbedUrl || url}
            originalUrl={url}
            title="Bilibili"
            playing={playing}
            start={start}
            onReady={onReady}
            onProgress={handleProgress}
          />
        ) : youtube ? (
          <EmbedPlayer
            key={url}
            ref={playerRef}
            embedUrl={youtubeEmbedUrl || toYouTubeEmbedUrl(url, 0) || url}
            originalUrl={url}
            title="YouTube"
            playing={playing}
            start={start}
            onReady={onReady}
            onProgress={handleProgress}
          />
        ) : (
          <NativePlayer key={url + (audioUrl ?? '')} ref={playerRef} url={url} audioUrl={audioUrl} audioOnly={audio}
            playing={playing}
            onReady={onReady} onProgress={handleProgress} onError={setupError} />
        )}
      </div>

      {reserveSubtitleBanner && (
        <div
          className={
            activeSubtitle && showSubtitleOverlay && !dictationMode
              ? "smn-subtitle-banner has-subtitle"
              : "smn-subtitle-banner is-empty"
          }
        >
          {dictationMode ? (
            <span className="smn-dictation-hint">
              Dictation Mode — Listen and type in your note. Use "Reveal answer" to compare.
            </span>
          ) : activeSubtitle && showSubtitleOverlay ? (
            <>
              <span className="smn-subtitle-banner-time">
                {formatSecondsAsTimestamp(activeSubtitle.start)}
              </span>
              <span className="smn-subtitle-banner-text">
                {activeSubtitle.text}
              </span>
            </>
          ) : null}
        </div>
      )}

      {playlist && (
        <div
          className="smn-playlist-nav"
        >
          <button
            className="smn-playlist-button" aria-label="Previous item"
            onClick={() => {
              if (playlist.currentIndex > 0)
                onNavigatePlaylist?.(playlist.files[playlist.currentIndex - 1]);
            }}
            disabled={playlist.currentIndex <= 0}
          >
            ◀
          </button>
          <span>
            {playlist.currentIndex + 1} / {playlist.files.length}
          </span>
          <button
            className="smn-playlist-button" aria-label="Next item"
            onClick={() => {
              if (playlist.currentIndex < playlist.files.length - 1)
                onNavigatePlaylist?.(playlist.files[playlist.currentIndex + 1]);
            }}
            disabled={playlist.currentIndex >= playlist.files.length - 1}
          >
            ▶
          </button>
        </div>
      )}

      {hasSubtitles && showSubtitleBrowser && (
        <div ref={subtitleListRef} className="smn-subtitle-browser">
          <div
            className="smn-subtitle-browser-header"
          >
            Subtitles ({subtitleList.length})
          </div>
          {subtitleItems}
        </div>
      )}
    </div>
  );
};

export default VideoContainer;
