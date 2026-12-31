/**
 * VideoContainer.tsx — React media player component
 *
 * Supports video and audio modes:
 *   - Video fills the available height, with a subtitle overlay at the bottom.
 *   - Audio uses compact controls, leaving space for subtitles and the playlist.
 *
 * Detects audio by URL extension (.mp3/.m4a/.ogg, etc.).
 */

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

interface PlayerHandle {
  seekTo(seconds: number): void;
  getCurrentTime(): number;
  props?: {
    playing?: boolean;
  };
}

// ---- Types ----

export interface PlaylistInfo {
  files: TFile[];
  currentIndex: number;
}

interface VideoContainerProps {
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
  // Allow explicit audio detection because local blob URLs have no file extension.
  isAudio?: boolean;
  // Direct URLs from yt-dlp often lack file extensions; avoid platform players.
  forceNativePlayer?: boolean;
  // Dictation mode
  dictationMode?: boolean;
  dictationLoopCount?: number;  // 0 = unlimited.
  dictationLoopGap?: number;    // Gap in seconds.
}

// ---- Component ----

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
}) => {
  const playerRef = useRef<PlayerHandle | null>(null);
  const nativeVideoRef = useRef<HTMLVideoElement | null>(null);
  const subtitleListRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [activeSubtitle, setActiveSubtitle] = useState<SubtitleCue | null>(null);

  // Dictation loop state.
  const loopCountRef = useRef(0);
  const loopPauseRef = useRef(false);

  // Reset the loop count when the subtitle changes.
  useEffect(() => {
    loopCountRef.current = 0;
    loopPauseRef.current = false;
  }, [activeSubtitle?.start]);

  // Prefer the explicit isAudio flag because local blob URLs have no file extension.
  const audio = isAudioProp ?? isAudioFile(url);
  const hls = isHlsUrl(url);
  const bilibili = !forceNativePlayer && isBilibiliUrl(url);
  const youtube = !forceNativePlayer && isYouTubeUrl(url);
  const bilibiliEmbedUrl = bilibili ? toBilibiliEmbedUrl(url, start || 0) : null;
  const youtubeEmbedUrl = youtube ? toYouTubeEmbedUrl(url, start || 0) : null;

  // Compute font size from settings.
  const sizeMap: Record<string, { text: string; ts: string }> = {
    small: { text: "13px", ts: "10px" },
    medium: { text: "15px", ts: "12px" },
    large: { text: "18px", ts: "14px" },
    xlarge: { text: "22px", ts: "16px" },
  };
  const fs = sizeMap[subtitleOverlayFontSize] || sizeMap.large;
  const subtitleList = subtitles ?? [];

  // ---- Effects ----

  useEffect(() => {
    setPlaying(false);
    if (bilibili || youtube) return;
    const timer = window.setTimeout(() => setPlaying(true), 400);
    return () => window.clearTimeout(timer);
  }, [bilibili, youtube, url]);

  useEffect(() => {
    const video = nativeVideoRef.current;
    if (!video || !forceNativePlayer || hls) return;
    if (playing) {
      void video.play().catch(() => {
        // Autoplay can be blocked; the visible controls still let users start playback.
      });
    } else {
      video.pause();
    }
  }, [forceNativePlayer, hls, playing, url]);

  useEffect(() => {
    if (activeSubtitle && subtitleListRef.current) {
      const el = subtitleListRef.current.querySelector('[data-active="true"]');
      if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeSubtitle]);

  // ---- Event handlers ----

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
    // Dictation mode: repeat the current cue with a configurable limit and gap.
    if (dictationMode && activeSubtitle && playerRef.current) {
      const endTime = activeSubtitle.end;
      const startTime = activeSubtitle.start;
      if (currentTime >= endTime && !loopPauseRef.current) {
        const maxCount = dictationLoopCount || 0;
        loopCountRef.current++;
        if (maxCount > 0 && loopCountRef.current >= maxCount) {
          // Advance to the next cue after reaching the repetition limit.
          const idx = subtitleList.findIndex((c) => c.start === activeSubtitle.start);
          if (idx >= 0 && idx < subtitleList.length - 1) {
            playerRef.current.seekTo(subtitleList[idx + 1].start);
          }
          loopCountRef.current = 0;
        } else {
          // Pause between repetitions.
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
    // Update the active cue immediately so loop logic does not use stale data.
    setActiveSubtitle(cue);
    onSubtitleChange(cue);
    loopCountRef.current = 0;
    loopPauseRef.current = false;
    if (playerRef.current) playerRef.current.seekTo(cue.start);
  };

  const hasSubtitles = subtitles && subtitles.length > 0;
  const reserveSubtitleBanner = Boolean(dictationMode || showSubtitleOverlay);

  // ---- Rendering ----

  // Player sizing:
  //   Video: 100% width/height with flex: 1 to fill the available space.
  //   Audio: 100% width and a fixed 54px height for compact controls.
  const playerStyle: React.CSSProperties = audio
    ? { width: "100%", height: "54px" }
    : { width: "100%", height: "100%" };

  // Video fills the container; audio uses only its content height.
  const playerWrapperStyle: React.CSSProperties = audio
    ? { position: "relative", flex: "0 0 auto" }
    : { position: "relative", flex: "1 1 auto", minHeight: 0 };

  // Subtitles fill the remaining space in audio mode.
  const subtitleStyle: React.CSSProperties = audio
    ? {
        flex: "1 1 auto",
        overflowY: "auto",
        borderTop: "1px solid var(--background-modifier-border)",
        backgroundColor: "var(--background-primary)",
      }
    : {
        flex: "0 0 auto",
        maxHeight: "38%",
        overflowY: "auto",
        borderTop: "1px solid var(--background-modifier-border)",
        backgroundColor: "var(--background-primary)",
      };

  const subtitleItems = hasSubtitles
    ? subtitleList.map((cue, idx) => {
        const isActive = activeSubtitle && activeSubtitle.start === cue.start;
        return (
          <div
            key={idx}
            data-active={isActive ? "true" : "false"}
            onClick={() => handleSubtitleClick(cue)}
            className={isActive ? "smn-subtitle-row is-active" : "smn-subtitle-row"}
            style={{
              padding: "5px 10px",
              cursor: "pointer",
              borderBottom: "1px solid var(--background-modifier-border)",
              backgroundColor: isActive ? "var(--interactive-accent)" : "transparent",
              color: isActive ? "var(--text-on-accent)" : "var(--text-normal)",
              fontSize: "12px",
              lineHeight: "1.4",
              transition: "background-color 0.15s",
            }}
          >
            <span
              className="smn-subtitle-time"
              style={{
                fontWeight: 600,
                marginRight: "8px",
                opacity: isActive ? 1 : 0.65,
                fontSize: "10px",
                fontFamily: "var(--font-monospace)",
                whiteSpace: "nowrap",
              }}
            >
              {formatSecondsAsTimestamp(cue.start)}
            </span>
            {/* Hide text in dictation mode while keeping clickable timestamps. */}
            <span
              className="smn-subtitle-text"
              style={dictationMode ? { visibility: "hidden" } : undefined}
            >
              {cue.text}
            </span>
          </div>
        );
      })
    : null;

  return (
    <div
      className="smn-video-container"
      style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%" }}
    >
      {/* Player container. */}
      <div
        className={
          audio
            ? "smn-player-wrapper is-audio"
            : bilibili
              ? "smn-player-wrapper is-embed"
              : "smn-player-wrapper"
        }
        style={playerWrapperStyle}
      >
        {hls ? (
          <HlsPlayer
            key={url}
            ref={playerRef}
            url={url}
            playing={playing}
            width={playerStyle.width ?? "100%"}
            height={playerStyle.height ?? "100%"}
            start={start}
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
            width={playerStyle.width ?? "100%"}
            height={playerStyle.height ?? "100%"}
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
            width={playerStyle.width ?? "100%"}
            height={playerStyle.height ?? "100%"}
            start={start}
            onReady={onReady}
            onProgress={handleProgress}
          />
        ) : forceNativePlayer ? (
          <video
            key={url}
            ref={(video) => {
              nativeVideoRef.current = video;
              if (!video) {
                playerRef.current = null;
                return;
              }
              playerRef.current = {
                seekTo(seconds: number) {
                  video.currentTime = seconds;
                },
                getCurrentTime() {
                  return video.currentTime || 0;
                },
                props: {
                  playing,
                },
              };
            }}
            src={url}
            controls
            playsInline
            style={{
              width: playerStyle.width,
              height: playerStyle.height,
              display: "block",
              backgroundColor: "black",
            }}
            onLoadedMetadata={onReady}
            onCanPlay={() => {
              if (playing) {
                void nativeVideoRef.current?.play().catch(() => {
                  // Autoplay can be blocked; controls remain visible.
                });
              }
            }}
            onTimeUpdate={(event) => {
              handleProgress({
                playedSeconds: (event.currentTarget as HTMLVideoElement).currentTime || 0,
              });
            }}
            onError={() =>
              setupError(
                "This direct URL could not be played by Obsidian's native media element. Try refreshing the yt-dlp mapping, choosing iframe mode, or resolving with cookies if the site requires them.",
              )
            }
          />
        ) : (
          <video
            key={url}
            ref={(video) => {
              nativeVideoRef.current = video;
              if (!video) {
                playerRef.current = null;
                return;
              }
              playerRef.current = {
                seekTo(seconds: number) {
                  video.currentTime = seconds;
                },
                getCurrentTime() {
                  return video.currentTime || 0;
                },
                props: {
                  playing,
                },
              };
            }}
            src={url}
            controls
            playsInline
            style={{
              width: playerStyle.width,
              height: playerStyle.height,
              display: "block",
              backgroundColor: "black",
            }}
            onLoadedMetadata={onReady}
            onCanPlay={() => {
              if (playing) {
                void nativeVideoRef.current?.play().catch(() => {
                  // Autoplay can be blocked; controls remain visible.
                });
              }
            }}
            onTimeUpdate={(event) => {
              handleProgress({
                playedSeconds: (event.currentTarget as HTMLVideoElement).currentTime || 0,
              });
            }}
            onError={() =>
              setupError(
                /^https?:\/\//i.test(url) && !/\.(mp4|m4v|mov|webm|mp3|m4a|aac|ogg|oga|wav|flac|opus|mkv|avi|wmv|ogv)(?:[/?#]|$)/i.test(url)
                  ? "This URL is not a directly playable media file. Try resolving it with yt-dlp, using a direct media URL, or opening it externally."
                  : "Video is unplayable due to privacy settings, streaming permissions, or unsupported media format.",
              )
            }
          />
        )}
      </div>

      {/* Reserve space for the current subtitle banner to prevent layout shifts. */}
      {reserveSubtitleBanner && (
        <div
          className={
            activeSubtitle && showSubtitleOverlay && !dictationMode
              ? "smn-subtitle-banner has-subtitle"
              : "smn-subtitle-banner is-empty"
          }
          style={{
            flex: "0 0 auto",
            minHeight: "4.5em",
            maxHeight: "4.5em",
            overflow: "hidden",
            display: "flex",
            alignItems: "flex-start",
            gap: 0,
            padding: activeSubtitle && showSubtitleOverlay && !dictationMode ? "14px 16px" : 0,
            borderTop: "1px solid var(--background-modifier-border)",
            borderBottom: "1px solid var(--background-modifier-border)",
            background: activeSubtitle && showSubtitleOverlay && !dictationMode
              ? "linear-gradient(135deg, var(--background-primary) 0%, var(--background-secondary) 100%)"
              : dictationMode
                ? "var(--background-modifier-error)"
                : "transparent",
            color: "var(--text-normal)",
            fontSize: fs.text,
            lineHeight: "1.6",
            fontWeight: 500,
            transition: "background 0.15s",
            userSelect: dictationMode ? "none" : "text",
          }}
        >
          {dictationMode ? (
            <span style={{ fontSize: fs.ts, fontWeight: 700, color: "var(--text-error)",
              textTransform: "uppercase", letterSpacing: "0.5px" }}>
              Dictation Mode — Listen and type in your note. Use "Reveal answer" to compare.
            </span>
          ) : activeSubtitle && showSubtitleOverlay ? (
            <>
              <span className="smn-subtitle-banner-time" style={{ fontWeight: 700, marginRight: "12px", fontSize: fs.ts,
                color: "var(--text-accent)", fontFamily: "var(--font-monospace)",
                background: "var(--background-modifier-hover)", padding: "2px 8px", borderRadius: "4px",
                flexShrink: 0, alignSelf: "flex-start", userSelect: "text" }}>
                {formatSecondsAsTimestamp(activeSubtitle.start)}
              </span>
              <span className="smn-subtitle-banner-text" style={{
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
                userSelect: "text",
                cursor: "text",
              }}>
                {activeSubtitle.text}
              </span>
            </>
          ) : null}
        </div>
      )}

      {/* Playlist navigation. */}
      {playlist && (
        <div
          className="smn-playlist-nav"
          style={{
            flex: "0 0 auto",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "10px",
            padding: "4px 8px",
            borderTop: "1px solid var(--background-modifier-border)",
            backgroundColor: "var(--background-secondary)",
            fontSize: "11px",
          }}
        >
          <button
            className="smn-playlist-button"
            onClick={() => {
              if (playlist.currentIndex > 0)
                onNavigatePlaylist?.(playlist.files[playlist.currentIndex - 1]);
            }}
            disabled={playlist.currentIndex <= 0}
            style={{
              padding: "1px 8px",
              cursor: playlist.currentIndex > 0 ? "pointer" : "default",
              opacity: playlist.currentIndex > 0 ? 1 : 0.3,
              border: "1px solid var(--background-modifier-border)",
              borderRadius: "4px",
              background: "var(--background-primary)",
              color: "var(--text-normal)",
              fontSize: "13px",
            }}
          >
            ◀
          </button>
          <span style={{ color: "var(--text-muted)", minWidth: "40px", textAlign: "center" }}>
            {playlist.currentIndex + 1} / {playlist.files.length}
          </span>
          <button
            className="smn-playlist-button"
            onClick={() => {
              if (playlist.currentIndex < playlist.files.length - 1)
                onNavigatePlaylist?.(playlist.files[playlist.currentIndex + 1]);
            }}
            disabled={playlist.currentIndex >= playlist.files.length - 1}
            style={{
              padding: "1px 8px",
              cursor: playlist.currentIndex < playlist.files.length - 1 ? "pointer" : "default",
              opacity: playlist.currentIndex < playlist.files.length - 1 ? 1 : 0.3,
              border: "1px solid var(--background-modifier-border)",
              borderRadius: "4px",
              background: "var(--background-primary)",
              color: "var(--text-normal)",
              fontSize: "13px",
            }}
          >
            ▶
          </button>
        </div>
      )}

      {/* Subtitle browser. */}
      {hasSubtitles && showSubtitleBrowser && (
        <div ref={subtitleListRef} className="smn-subtitle-browser" style={subtitleStyle}>
          <div
            className="smn-subtitle-browser-header"
            style={{
              padding: "5px 10px",
              fontSize: "10px",
              fontWeight: 600,
              color: "var(--text-muted)",
              textTransform: "uppercase",
              letterSpacing: "0.5px",
              borderBottom: "1px solid var(--background-modifier-border)",
              position: "sticky",
              top: 0,
              backgroundColor: "var(--background-primary)",
              zIndex: 1,
            }}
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
