import { Platform } from 'obsidian';
import { bindHls } from '../../media/hls';
import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";

import type { PlayerHandle } from '../../media/player';

interface HlsPlayerProps {
  url: string;
  playing: boolean;
  progressInterval?: number;
  onReady: () => void;
  onProgress: (state: { playedSeconds: number }) => void;
  onError: (message: string) => void;
}

const HlsPlayer = forwardRef<PlayerHandle, HlsPlayerProps>(
  (
    {
      url,
      playing,
      progressInterval = 200,
      onReady,
      onProgress,
      onError,
    },
    ref,
  ) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const session = useRef<ReturnType<typeof bindHls> | null>(null);
    const readyRef = useRef(false);
    const onReadyRef = useRef(onReady);
    const onProgressRef = useRef(onProgress);
    const onErrorRef = useRef(onError);

    useEffect(() => {
      onReadyRef.current = onReady;
      onProgressRef.current = onProgress;
      onErrorRef.current = onError;
    });

    useImperativeHandle(ref, () => ({
      seekTo(seconds: number) {
        if (videoRef.current) videoRef.current.currentTime = seconds;
      },
      getCurrentTime() {
        return videoRef.current?.currentTime ?? 0;
      },
      props: { get playing() { return videoRef.current ? !videoRef.current.paused : false; } },
    }), []);

    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;
      readyRef.current = false;
      const active = bindHls(video, url, Platform.isIosApp, () => {
        readyRef.current = true;
        onReadyRef.current();
      }, message => onErrorRef.current(message));
      session.current = active;
      return () => {
        session.current = null;
        readyRef.current = false;
        active.destroy();
      };
    }, [url]);

    useEffect(() => {
      session.current?.setPlaying(playing);
    }, [playing, url]);

    useEffect(() => {
      const timer = window.setInterval(() => {
        if (readyRef.current) onProgressRef.current({ playedSeconds: videoRef.current?.currentTime ?? 0 });
      }, progressInterval);
      return () => window.clearInterval(timer);
    }, [progressInterval]);

    return (
      <video
        ref={videoRef}
        controls
        preload="auto"
        playsInline
        className="smn-media-element"
      />
    );
  },
);

HlsPlayer.displayName = "HlsPlayer";

export default HlsPlayer;
