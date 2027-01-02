/** Explain the failing stage without presenting URL extraction as verified playback. */
export function extractionFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/ENOENT|not recognized|cannot find.*file/i.test(message)) return 'yt-dlp was not found. Check its executable path in settings.';
  if (/javascript|js runtime|ejs|challenge/i.test(message)) return 'yt-dlp could not complete extraction. Check the installed yt-dlp, yt-dlp-ejs and supported JavaScript runtime versions. Use Original playback meanwhile.';
  if (/403|forbidden|sign in|cookies|po.?token|bot|restricted|private/i.test(message)) return 'The website refused yt-dlp extraction or requires access that this plugin does not provide. Use Original playback, or an authorized local media file. Refreshing split URLs alone will not fix this.';
  if (/timeout|timed out|ETIMEDOUT|ENOTFOUND|network/i.test(message)) return 'yt-dlp could not reach the source before timing out. Check the network and use Original playback.';
  return 'yt-dlp extraction failed. Check the same URL with your local yt-dlp installation; use Original playback or a local MP4. This is an extraction failure, before browser playback.';
}

export function mediaFailure(code?: number): string {
  const reason = code === 2 ? 'Network or server access failed' : code === 3 ? 'The browser could not decode this media' : code === 4 ? 'The source is inaccessible or uses an unsupported format' : 'Native media playback failed';
  return `${reason} (media error ${code || 'unknown'}). URL extraction does not verify playback. Use Original playback or a local H.264/AAC MP4.`;
}
