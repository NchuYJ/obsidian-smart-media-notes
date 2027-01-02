import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { PlayerHandle } from '../../media/player';
import { bindSplitAudio } from '../../media/splitStreams';
import { mediaFailure } from '../../media/diagnostics';

interface Props {
  url: string; audioUrl?: string; audioOnly?: boolean; playing: boolean;
  onReady: () => void; onProgress: (state: { playedSeconds: number }) => void;
  onError: (message: string) => void;
}
export default forwardRef<PlayerHandle, Props>(function NativePlayer({ url, audioUrl, audioOnly, playing, onReady, onProgress, onError }, ref) {
  const primary = useRef<HTMLMediaElement | null>(null), audio = useRef<HTMLAudioElement>(null);
  const error = useRef(onError); error.current = onError;
  useImperativeHandle(ref, () => ({
    seekTo(seconds) { if (primary.current) primary.current.currentTime = seconds; },
    getCurrentTime() { return primary.current?.currentTime || 0; },
    props: { get playing() { return primary.current ? !primary.current.paused : false; } },
  }), []);
  useEffect(() => {
    const media = primary.current;
    if (media && audio.current && audioUrl) return bindSplitAudio(media, audio.current, message => error.current(message));
    return () => media?.pause();
  }, [url, audioUrl, audioOnly]);
  useEffect(() => {
    if (playing) void primary.current?.play().catch(() => { /* Visible controls remain available when autoplay is blocked. */ });
    else primary.current?.pause();
  }, [playing, url, audioOnly]);
  const Element = audioOnly ? 'audio' : 'video';
  return <>
    <Element ref={element => { primary.current = element; }} src={url} controls playsInline className="smn-media-element"
      onLoadedMetadata={onReady}
      onTimeUpdate={event => onProgress({ playedSeconds: event.currentTarget.currentTime || 0 })}
      onError={event => onError(mediaFailure(event.currentTarget.error?.code))} />
    {!audioOnly && audioUrl && <audio ref={audio} src={audioUrl} preload="auto" className="smn-hidden-audio" aria-hidden="true" />}
  </>;
});
