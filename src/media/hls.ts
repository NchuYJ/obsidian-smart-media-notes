import Hls, { type ErrorData } from 'hls.js';

function hlsFailure(data: ErrorData): string {
  const code = data.response?.code;
  const reason = code ? `HTTP ${code}` : data.type === Hls.ErrorTypes.NETWORK_ERROR
    ? 'Check network access and cross-origin permissions for playlists and segments'
    : 'Check the stream format and browser codec support';
  // The raw error, response and request URLs can contain signed query parameters.
  return `HLS ${data.details}. ${reason}.`;
}

/** Own exactly one HLS session, including pending play requests and teardown. */
export function bindHls(video: HTMLVideoElement, url: string, preferNative: boolean,
  onReady: () => void, onError: (message: string) => void) {
  const native = !!video.canPlayType('application/vnd.apple.mpegurl');
  const mse = Hls.isSupported();
  let hls: Hls | undefined;
  let ready = false, closed = false, failed = false, recovered = false;
  let requested = false, pendingPlay = false, generation = 0;
  let wasPlayingOnSeek = false;
  let previousError = '';
  const fail = (reason: string) => {
    if (closed || failed) return;
    failed = true;
    hls?.stopLoad();
    onError(previousError ? `${previousError} ${reason}` : reason);
  };
  const play = () => {
    if (closed || failed || !requested || !pendingPlay) return;
    // Attaching MediaSource can abort an early play(). Native iOS playback
    // may need play() itself to initiate loading.
    if (hls && video.readyState < 3) return;
    pendingPlay = false;
    const attempt = generation;
    void video.play().catch((error: unknown) => {
      if (attempt !== generation || !requested || closed || failed) return;
      const name = (error as { name?: string } | null)?.name;
      if (name === 'NotAllowedError' || name === 'AbortError') return;
      if (!video.error) fail('HLS playback could not start.');
    });
  };
  const markReady = () => {
    if (closed || failed || ready) return;
    ready = true;
    onReady();
  };
  const seeking = () => { wasPlayingOnSeek = !video.paused; };
  const cancelResume = () => { wasPlayingOnSeek = false; };
  const canPlay = () => {
    markReady();
    // Chromium can pause during a seek into an unbuffered range.
    if (wasPlayingOnSeek && video.paused && !video.seeking) pendingPlay = requested = true;
    if (!video.seeking) cancelResume();
    play();
  };
  const start = (useMse: boolean) => {
    generation++;
    pendingPlay = requested;
    if (useMse) {
      const engine = new Hls();
      hls = engine;
      engine.on(Hls.Events.ERROR, (_, data) => {
        if (closed || failed || engine !== hls || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recoverDecode()) return;
        const message = hlsFailure(data);
        if (!ready && native && !previousError && !data.response?.code) {
          previousError = message;
          hls = undefined;
          engine.destroy();
          start(false);
        } else fail(message);
      });
      engine.loadSource(url);
      engine.attachMedia(video);
    } else {
      video.src = url;
      play();
    }
  };
  const recoverDecode = () => {
    if (!hls || recovered || video.error?.code !== 3) return false;
    recovered = true;
    generation++;
    pendingPlay = requested;
    hls.recoverMediaError();
    return true;
  };
  const mediaError = () => {
    if (closed || failed || !video.error || recoverDecode()) return;
    const message = `${hls ? 'HLS' : 'Native HLS'} media error ${video.error.code}.`;
    if (!hls && !ready && mse && !previousError) {
      previousError = message;
      video.removeAttribute('src');
      video.load();
      start(true);
    } else fail(message);
  };
  video.addEventListener('loadedmetadata', markReady);
  video.addEventListener('seeking', seeking);
  video.addEventListener('pointerdown', cancelResume);
  video.addEventListener('keydown', cancelResume);
  video.addEventListener('canplay', canPlay);
  video.addEventListener('error', mediaError);
  if (mse || native) start(mse && !(preferNative && native));
  else fail('This browser supports neither MediaSource HLS nor native HLS playback.');

  return {
    setPlaying(playing: boolean) {
      if (closed || failed) return;
      requested = pendingPlay = playing;
      if (playing) play();
      else { cancelResume(); generation++; video.pause(); }
    },
    destroy() {
      if (closed) return;
      closed = true;
      video.removeEventListener('loadedmetadata', markReady);
      video.removeEventListener('seeking', seeking);
      video.removeEventListener('pointerdown', cancelResume);
      video.removeEventListener('keydown', cancelResume);
      video.removeEventListener('canplay', canPlay);
      video.removeEventListener('error', mediaError);
      video.pause();
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    },
  };
}
